export { FORMAT_VERSION, renderJson } from "./render/json.js";
export type { Commit, HistoryQuery } from "./scan/checkout.js";
export type {
  CopiedCodeFacts,
  CopyOrigin,
  CopySignal,
  WrittenInCommit,
  WrittenInFile,
} from "./scan/copied-code/index.js";
export { copiedCodeFinder } from "./scan/copied-code/index.js";
export { ScanRefused } from "./scan/git.js";
export { identityString } from "./scan/identity.js";
export type {
  Ecosystem,
  FoundItem,
  Identity,
  Item,
  JsonValue,
  Kind,
  ManifestCapFacts,
  OverrideFacts,
  Place,
  UpdateBot,
  UpdateBotCapFacts,
  VersionCapFacts,
  WrittenLink,
} from "./scan/item.js";
export { entryKey, KINDS } from "./scan/item.js";
export type { PatchFacts } from "./scan/npm/index.js";
export { npmCapFinder, npmFinders, npmOverrideFinder, npmPatchFinder } from "./scan/npm/index.js";
export { pypiCapFinder, pypiFinders, pypiOverrideFinder } from "./scan/pypi/index.js";
export type {
  AddedLinks,
  FileContext,
  Finder,
  LocatedItem,
  Repo,
  RepoContext,
  RepoFinder,
  Scanned,
  ScanOptions,
  ScanResult,
  ScanWarning,
  SecondStageFinder,
  SecondStageFound,
} from "./scan/scan.js";
export { scan } from "./scan/scan.js";
export {
  dependabotCapFinder,
  renovateCapFinder,
  updateBotFinders,
} from "./scan/update-bots/index.js";
export type { WorkaroundFacts, WorkaroundSpot } from "./scan/workarounds/index.js";
export { workaroundFinder } from "./scan/workarounds/index.js";
