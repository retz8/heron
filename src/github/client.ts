/** A call to GitHub that failed: the run fails with it. */
export class GitHubFailed extends Error {
  override readonly name: string = "GitHubFailed";
  /** GitHub's answer, when it gave one: its status and its message. */
  readonly answered: { readonly status: number; readonly message: string } | undefined;

  constructor(message: string, answered?: { status: number; message: string }) {
    super(message);
    this.answered = answered;
  }
}

/** How long to wait, in milliseconds, before a call is made again. */
export type Sleep = (milliseconds: number) => Promise<void>;

export interface GitHubOptions {
  /** GitHub's REST API, `GITHUB_API_URL` in a run. */
  readonly apiUrl: string;
  readonly token: string;
  readonly sleep?: Sleep;
  /** How many times a call is made again when GitHub asks to wait; three by default. */
  readonly retries?: number;
  /** The clock, in milliseconds, against which a rate limit's reset is read. */
  readonly now?: () => number;
}

/** What a call answered: its body, read as JSON, and the link to the next page, if any. */
export interface Answered<T> {
  readonly body: T;
  readonly next: string | undefined;
}

/** GitHub's REST API, with the run's token. */
export class GitHub {
  readonly #apiUrl: string;
  readonly #token: string;
  readonly #sleep: Sleep;
  readonly #retries: number;
  readonly #now: () => number;
  #remaining: number | undefined;
  #calls = 0;

  constructor(options: GitHubOptions) {
    this.#apiUrl = options.apiUrl.replace(/\/+$/, "");
    this.#token = options.token;
    this.#sleep =
      options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))));
    this.#retries = options.retries ?? 3;
    this.#now = options.now ?? Date.now;
  }

  /** How many calls the rate limit leaves, by the last answer; undefined when none said. */
  get remaining(): number | undefined {
    return this.#remaining;
  }

  /** How many calls were made, each try counted. */
  get calls(): number {
    return this.#calls;
  }

  /** Whether one more call leaves at least `reserve` calls for the rest of the run. */
  canSpare(reserve: number): boolean {
    return this.#remaining === undefined || this.#remaining - 1 >= reserve;
  }

  /** Reads a resource; undefined when GitHub answers 404, not found with the run's token. */
  async get<T>(path: string, query: Record<string, string> = {}): Promise<Answered<T> | undefined> {
    const url = new URL(path.startsWith("http") ? path : `${this.#apiUrl}${path}`);
    if (url.origin !== new URL(this.#apiUrl).origin) {
      throw new GitHubFailed(`GitHub pointed to ${url.origin}, outside its API; the token stays.`);
    }
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return this.#call<T>("GET", url.toString(), undefined, true);
  }

  /** Makes a resource. Any answer that is not a success fails the run. */
  async post<T>(path: string, body: unknown): Promise<T> {
    const answered = await this.#call<T>("POST", `${this.#apiUrl}${path}`, body, false);
    if (answered === undefined) throw new GitHubFailed(`GitHub answered 404 to POST ${path}.`);
    return answered.body;
  }

  async #call<T>(
    method: string,
    url: string,
    body: unknown,
    notFoundIsAnswer: boolean,
  ): Promise<Answered<T> | undefined> {
    for (let attempt = 0; ; attempt++) {
      this.#calls++;
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${this.#token}`,
            "user-agent": "heron",
            "x-github-api-version": "2022-11-28",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new GitHubFailed(`${method} ${shown(url)} could not reach GitHub: ${reason}`);
      }
      const remaining = Number.parseInt(response.headers.get("x-ratelimit-remaining") ?? "", 10);
      if (Number.isInteger(remaining)) this.#remaining = remaining;
      if (response.ok) {
        const text = await response.text();
        return { body: (text === "" ? null : JSON.parse(text)) as T, next: nextPage(response) };
      }
      if (response.status === 404 && notFoundIsAnswer) {
        await response.body?.cancel();
        return undefined;
      }
      const wait = this.#waitAsked(response);
      const message = await errorMessage(response);
      if (wait === undefined || attempt >= this.#retries) {
        throw new GitHubFailed(
          `GitHub answered ${response.status} to ${method} ${shown(url)}: ${message}`,
          { status: response.status, message },
        );
      }
      await this.#sleep(wait);
    }
  }

  /**
   * How long GitHub's answer asks to wait before the call is made again: `retry-after`, or the
   * rate limit's reset when no call remains; undefined when it asks for no new call.
   */
  #waitAsked(response: Response): number | undefined {
    if (response.status !== 403 && response.status !== 429) return undefined;
    const retryAfter = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
    if (Number.isInteger(retryAfter) && retryAfter >= 0) return retryAfter * 1000;
    const reset = Number.parseInt(response.headers.get("x-ratelimit-reset") ?? "", 10);
    if (response.headers.get("x-ratelimit-remaining") === "0" && Number.isInteger(reset)) {
      return Math.max(0, reset * 1000 - this.#now());
    }
    return undefined;
  }
}

/** The link to the next page of a list, from the `link` header. */
function nextPage(response: Response): string | undefined {
  const header = response.headers.get("link");
  if (header === null) return undefined;
  for (const part of header.split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part);
    if (match?.[1] !== undefined) return match[1];
  }
  return undefined;
}

async function errorMessage(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // Not JSON: the text itself.
  }
  return text.trim().slice(0, 200) || response.statusText || "no message";
}

/** A URL as an error shows it: its path and query, without the API's host. */
function shown(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

/** A path in a repository, each segment escaped for a URL. */
export function urlPath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}
