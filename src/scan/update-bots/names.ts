import type { Ecosystem } from "../item.js";

/** Whether a matcher entry is a `/regex/`, as Renovate reads one. */
function isRegex(entry: string): boolean {
  return entry.length > 1 && entry.startsWith("/") && (entry.endsWith("/") || entry.endsWith("/i"));
}

/** Whether a matcher entry is a glob or a `/regex/`, not an exact name. */
export function isPattern(entry: string): boolean {
  return isRegex(entry) || /[*?[\]{}()|]/.test(entry);
}

/** Whether a Renovate matcher entry is a negation. */
export function isNegation(entry: string): boolean {
  return entry.startsWith("!");
}

/** The literal that matches every package, in both bots. */
export const EVERY_PACKAGE = "*";

/**
 * What a Renovate scope value means, fixed against Renovate's documentation (docs for Renovate
 * 45.33.0): the datasources, the categories and the managers of npm packages and of PyPI
 * packages, and the managers that can extract either.
 */
const NPM_DATASOURCES = ["npm", "unpkg"];
const PYPI_DATASOURCES = ["pypi"];
const NPM_CATEGORIES = ["js"];
const PYPI_CATEGORIES = ["python"];
const NPM_MANAGERS = ["npm", "bun", "bun-version", "deno", "meteor", "proto"];
const PYPI_MANAGERS = [
  "pep621",
  "pep723",
  "pip-compile",
  "pip_requirements",
  "pip_setup",
  "pipenv",
  "pixi",
  "poetry",
  "setup-cfg",
  "homeassistant-manifest",
];
const EITHER_MANAGERS = ["asdf", "mise", "renovate-config", "custom.regex", "custom.jsonata"];

export type ScopeMatcher = "matchDatasources" | "matchCategories" | "matchManagers";

export const SCOPE_MATCHERS: readonly ScopeMatcher[] = [
  "matchDatasources",
  "matchCategories",
  "matchManagers",
];

/** The ecosystems one exact scope value means: none, one, or both. */
export function scopeMeaning(matcher: ScopeMatcher, value: string): readonly Ecosystem[] {
  const [npm, pypi, either] =
    matcher === "matchDatasources"
      ? [NPM_DATASOURCES, PYPI_DATASOURCES, []]
      : matcher === "matchCategories"
        ? [NPM_CATEGORIES, PYPI_CATEGORIES, []]
        : [NPM_MANAGERS, PYPI_MANAGERS, EITHER_MANAGERS];
  if (either.includes(value)) return ["npm", "pypi"];
  if (npm.includes(value)) return ["npm"];
  if (pypi.includes(value)) return ["pypi"];
  return [];
}

/**
 * The managers Renovate supports, as its documentation lists them (Renovate 45.33.0): the
 * top-level keys of a config that are manager blocks.
 */
export const RENOVATE_MANAGERS: ReadonlySet<string> = new Set([
  "ansible",
  "ansible-galaxy",
  "ant",
  "apm",
  "argocd",
  "asdf",
  "azure-pipelines",
  "batect",
  "batect-wrapper",
  "bazel",
  "bazel-module",
  "bazelisk",
  "bicep",
  "bitbucket-pipelines",
  "bitrise",
  "buildkite",
  "buildpacks",
  "bun",
  "bun-version",
  "bundler",
  "cake",
  "cargo",
  "cdnurl",
  "circleci",
  "cloudbuild",
  "cocoapods",
  "composer",
  "conan",
  "copier",
  "cpanfile",
  "crossplane",
  "crow",
  "deno",
  "deps-edn",
  "devbox",
  "devcontainer",
  "docker-compose",
  "dockerfile",
  "droneci",
  "elm",
  "fleet",
  "flux",
  "fvm",
  "gemspec",
  "git-submodules",
  "github-actions",
  "gitlabci",
  "gitlabci-include",
  "glasskube",
  "gleam",
  "gomod",
  "gradle",
  "gradle-wrapper",
  "haskell-cabal",
  "helm-requirements",
  "helm-values",
  "helmfile",
  "helmsman",
  "helmv3",
  "hermit",
  "homeassistant-manifest",
  "homebrew",
  "html",
  "jenkins",
  "jsonnet-bundler",
  "julia",
  "kotlin-script",
  "kubernetes",
  "kustomize",
  "leiningen",
  "maven",
  "maven-wrapper",
  "meteor",
  "mint",
  "mise",
  "mix",
  "nix",
  "nodenv",
  "npm",
  "nuget",
  "nvm",
  "ocb",
  "osgi",
  "paket",
  "pep621",
  "pep723",
  "pip-compile",
  "pip_requirements",
  "pip_setup",
  "pipenv",
  "pixi",
  "poetry",
  "pre-commit",
  "proto",
  "pub",
  "puppet",
  "pyenv",
  "quadlet",
  "rebar",
  "renovate-config",
  "ruby-version",
  "runtime-version",
  "rust-toolchain",
  "sbt",
  "scalafmt",
  "setup-cfg",
  "smithy",
  "sveltos",
  "swift",
  "tekton",
  "terraform",
  "terraform-version",
  "terragrunt",
  "terragrunt-version",
  "tflint-plugin",
  "travis",
  "typst",
  "unity3d",
  "velaci",
  "vendir",
  "woodpecker",
  "xcodegen",
]);
