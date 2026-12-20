import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { posix } from "node:path";
import { onTestFinished } from "vitest";

/** One version of a path in an upstream's history, newest first. */
export interface FixtureVersion {
  readonly commit: string;
  /** What the path holds at the commit; absent where the commit deleted it. */
  readonly content?: string;
  /** For a directory, its tree hash at the commit. */
  readonly tree?: string;
}

export interface FixtureRepo {
  /** `owner/repo` as GitHub names it; the key it is listed by when unset. */
  readonly fullName?: string;
  readonly defaultBranch?: string;
  /** Its issues and pull requests, by number. */
  readonly issues?: Readonly<Record<number, "issue" | "pull">>;
  /**
   * Each path's history on the default branch, newest first; under `""`, the repository's own,
   * each version's `tree` its root tree.
   */
  readonly history?: Readonly<Record<string, readonly FixtureVersion[]>>;
}

/** An answer the stand-in gives in place of what it would give, to calls whose path matches. */
export interface FixtureFailure {
  readonly method?: string;
  readonly path: RegExp;
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** The message it answers with; `stand-in <status>` when unset. */
  readonly message?: string;
  /** How many calls it answers so; every one when unset. */
  readonly times?: number;
}

export interface Fixtures {
  /** By `owner/repo`, lowercase. */
  readonly repos?: Readonly<Record<string, FixtureRepo>>;
  readonly failures?: readonly FixtureFailure[];
  /** The `x-ratelimit-remaining` it answers with, given how many calls came before. */
  readonly remaining?: (calls: number) => number;
  /** How many commits a page of a history holds; 100 when unset. */
  readonly pageSize?: number;
}

/** A call the stand-in was asked. */
export interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly authorization: string | undefined;
}

export interface StandIn {
  readonly url: string;
  readonly calls: Call[];
  /** What it was asked to make, in order. */
  readonly made: {
    readonly blobs: { content: string; sha: string }[];
    readonly trees: unknown[];
    readonly commits: unknown[];
    readonly refs: unknown[];
    readonly pulls: { title: string; head: string; base: string; body: string; draft: boolean }[];
  };
}

/** Git's hash of a blob: what the stand-in gives as a file's `sha`. */
export function blobHash(content: string | Uint8Array): string {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  return createHash("sha1")
    .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
    .digest("hex");
}

/** A local stand-in for GitHub's REST API, answering from fixtures; closed when the test ends. */
export async function standInGitHub(fixtures: Fixtures = {}): Promise<StandIn> {
  const calls: Call[] = [];
  const made: StandIn["made"] = { blobs: [], trees: [], commits: [], refs: [], pulls: [] };
  const used = new Map<FixtureFailure, number>();
  let url = "";

  const repoOf = (owner: string, repo: string) => {
    const key = `${owner}/${repo}`.toLowerCase();
    const found = fixtures.repos?.[key];
    return found === undefined ? undefined : { key, ...found, fullName: found.fullName ?? key };
  };

  const answer = (
    method: string,
    path: string,
    query: Record<string, string>,
    body: unknown,
  ): { status: number; body?: unknown; headers?: Record<string, string> } => {
    const parts = path.split("/").slice(1).map(decodeURIComponent);
    if (parts[0] !== "repos") return { status: 404 };
    const [, owner = "", name = "", what, ...rest] = parts;
    const repo = repoOf(owner, name);
    if (method === "POST") {
      const sha = createHash("sha1")
        .update(JSON.stringify([path, body, calls.length]))
        .digest("hex");
      const tail = [what, ...rest].join("/");
      if (tail === "git/blobs") {
        const { content } = body as { content: string };
        made.blobs.push({ content: Buffer.from(content, "base64").toString("utf8"), sha });
      } else if (tail === "git/trees") made.trees.push(body);
      else if (tail === "git/commits") made.commits.push(body);
      else if (tail === "git/refs") made.refs.push(body);
      else if (tail === "pulls") {
        made.pulls.push(body as StandIn["made"]["pulls"][number]);
        const number = made.pulls.length;
        return {
          status: 201,
          body: { number, html_url: `https://github.com/${owner}/${name}/pull/${number}` },
        };
      } else return { status: 404 };
      return { status: 201, body: { sha } };
    }
    if (repo === undefined) return { status: 404 };
    if (what === undefined) {
      return {
        status: 200,
        body: { full_name: repo.fullName, default_branch: repo.defaultBranch ?? "main" },
      };
    }
    if (what === "issues" && rest.length === 1) {
      const number = Number(rest[0]);
      const kind = repo.issues?.[number];
      if (kind === undefined) return { status: 404 };
      const segment = kind === "pull" ? "pull" : "issues";
      return {
        status: 200,
        body: { html_url: `https://github.com/${repo.fullName}/${segment}/${number}` },
      };
    }
    if (what === "commits" && rest.length === 0) {
      const history = repo.history?.[query.path ?? ""] ?? [];
      const size = fixtures.pageSize ?? Number(query.per_page ?? 30);
      const page = Number(query.page ?? 1);
      const slice = history.slice((page - 1) * size, page * size);
      const headers: Record<string, string> = {};
      if (page * size < history.length) {
        const next = new URL(`${url}${path}`);
        for (const [k, v] of Object.entries(query)) next.searchParams.set(k, v);
        next.searchParams.set("page", String(page + 1));
        headers.link = `<${next}>; rel="next"`;
      }
      return { status: 200, body: slice.map(({ commit }) => ({ sha: commit })), headers };
    }
    if (what === "git" && rest[0] === "commits" && rest.length === 2) {
      const version = repo.history?.[""]?.find((v) => v.commit === rest[1]);
      if (version?.tree === undefined) return { status: 404 };
      return { status: 200, body: { sha: version.commit, tree: { sha: version.tree } } };
    }
    if (what === "contents") {
      const parent = rest.join("/");
      const entries = [];
      for (const [file, versions] of Object.entries(repo.history ?? {})) {
        const dir = posix.dirname(file) === "." ? "" : posix.dirname(file);
        if (dir !== parent) continue;
        const version = versions.find((v) => v.commit === query.ref);
        if (
          version === undefined ||
          (version.content === undefined && version.tree === undefined)
        ) {
          continue;
        }
        entries.push(
          version.tree === undefined
            ? {
                name: posix.basename(file),
                path: file,
                type: "file",
                sha: blobHash(version.content ?? ""),
              }
            : { name: posix.basename(file), path: file, type: "dir", sha: version.tree },
        );
      }
      return entries.length === 0 ? { status: 404 } : { status: 200, body: entries };
    }
    return { status: 404 };
  };

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    const parsed = new URL(request.url ?? "/", url);
    const method = request.method ?? "GET";
    const query = Object.fromEntries(parsed.searchParams);
    const body = text === "" ? undefined : JSON.parse(text);
    calls.push({
      method,
      path: parsed.pathname,
      query,
      body,
      authorization: request.headers.authorization,
    });

    const remaining = fixtures.remaining?.(calls.length - 1) ?? 5000;
    const base = { "content-type": "application/json", "x-ratelimit-remaining": String(remaining) };
    const failure = fixtures.failures?.find(
      (f) =>
        (f.method ?? "GET") === method &&
        f.path.test(parsed.pathname) &&
        (f.times === undefined || (used.get(f) ?? 0) < f.times),
    );
    if (failure !== undefined) {
      used.set(failure, (used.get(failure) ?? 0) + 1);
      response.writeHead(failure.status, { ...base, ...failure.headers });
      response.end(JSON.stringify({ message: failure.message ?? `stand-in ${failure.status}` }));
      return;
    }
    const answered = answer(method, parsed.pathname, query, body);
    response.writeHead(answered.status, { ...base, ...answered.headers });
    response.end(
      answered.body === undefined
        ? JSON.stringify({ message: "Not Found" })
        : JSON.stringify(answered.body),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  return { url, calls, made };
}
