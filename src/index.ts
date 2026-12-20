export type { AfterOptions, AfterOutput } from "./actions/after.js";
export { afterAction, titleOf } from "./actions/after.js";
export type { BeforeOutput } from "./actions/before.js";
export { beforeAction } from "./actions/before.js";
export type {
  Answer,
  AnswerEntry,
  AnswerLink,
  AnswerOrigin,
  AnswerPlace,
  CopiedCodeEntry,
  OriginEntry,
  WorkaroundEntry,
} from "./contract/answer.js";
export { ANSWER_SCHEMA, CONTRACT_VERSION } from "./contract/answer.js";
export { AnswerRefused, parseAnswer, readAnswer } from "./contract/answer-file.js";
export { INSTRUCTIONS } from "./contract/instructions.js";
export type { Material } from "./contract/material.js";
export { boundTo, prepareMaterial, renderPrompt, renderSchema } from "./contract/material.js";
export type { RunPaths, TrackedListing } from "./contract/paths.js";
export { checkPaths, isUnderPaths, PathsRefused, parsePaths } from "./contract/paths.js";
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
export { FINDERS, SECOND_STAGE, scanRepo } from "./scan/finders.js";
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
