import { baseName, dirName, resolveIn } from "../paths.js";
import { normalizeName, parseRequirement } from "../pypi/requirement.js";
import { parseToml, tomlString } from "../pypi/toml.js";
import type { RepoContext } from "../scan.js";
import type { CopyOrigin } from "./facts.js";
import { type Child, childUnits } from "./vendor-directories.js";

/** One unit pypa `vendoring` writes, with its origin when the requirements file names it. */
export interface VendoredChild extends Child {
  readonly origin: CopyOrigin | undefined;
}

/** What a `[tool.vendoring]` table gives: its units, and its requirements file, never a unit. */
export interface Vendored {
  readonly children: readonly VendoredChild[];
  readonly requirements: string | undefined;
}

const NOTHING: Vendored = { children: [], requirements: undefined };

/**
 * The units of a `pyproject.toml`'s `[tool.vendoring]`: the direct children of its
 * `destination`, the requirements file left out, each with the requirements line whose package
 * name matches it.
 */
export async function vendoredChildren(context: RepoContext, file: string): Promise<Vendored> {
  const text = await context.read(file);
  if (text === undefined || !text.includes("tool.vendoring")) return NOTHING;
  const parsed = parseToml(text);
  if ("error" in parsed) {
    context.warn(file, parsed.error);
    return NOTHING;
  }
  const base = dirName(file);
  const requirementsText = tomlString(parsed.tree, "tool", "vendoring", "requirements");
  const requirements =
    requirementsText === undefined ? undefined : resolveIn(base, requirementsText);
  const destinationText = tomlString(parsed.tree, "tool", "vendoring", "destination");
  const destination = destinationText === undefined ? undefined : resolveIn(base, destinationText);
  if (destination === undefined || destination === "" || !context.isTrackedDirectory(destination)) {
    return { children: [], requirements };
  }
  const lines =
    requirements === undefined
      ? new Map<string, CopyOrigin>()
      : await requirementLines(context, requirements);
  const children = childUnits(context, destination)
    .filter((child) => child.path !== requirements)
    .map((child) => ({ ...child, origin: lines.get(nameOf(child)) }));
  return { children, requirements };
}

/** The name a child is matched by: a directory's name, or a file's name without its extension. */
function nameOf(child: Child): string {
  const name = baseName(child.path);
  return normalizeName(child.unit === "file" ? name.replace(/\.[^.]*$/, "") : name);
}

/** The lines of a requirements file, by the normalized name of the package each names. */
async function requirementLines(
  context: RepoContext,
  file: string,
): Promise<Map<string, CopyOrigin>> {
  const origins = new Map<string, CopyOrigin>();
  if (!context.isTracked(file)) {
    context.warn(file, "is the requirements file [tool.vendoring] names, and it is not tracked");
    return origins;
  }
  const text = await context.read(file);
  if (text === undefined) return origins;
  for (const [index, raw] of text.split("\n").entries()) {
    const hash = raw.search(/(^|\s)#/);
    const line = (hash === -1 ? raw : raw.slice(0, hash)).trim();
    if (line === "" || line.startsWith("-")) continue;
    const requirement = parseRequirement(line);
    if (requirement === undefined) {
      context.warn(file, `line ${index + 1} could not be read as a requirement`);
      continue;
    }
    const pin = /^==\s*([^,;\s]+)$/.exec(requirement.specifier);
    const version = pin?.[1] ?? (requirement.specifier === "" ? null : requirement.specifier);
    const name = normalizeName(requirement.name);
    if (origins.has(name)) continue;
    origins.set(name, {
      signal: "vendoring",
      package: requirement.name,
      version,
      written: { file, lines: { start: index + 1, end: index + 1 } },
    });
  }
  return origins;
}
