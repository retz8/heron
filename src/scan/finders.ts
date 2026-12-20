import { copiedCodeFinder } from "./copied-code/index.js";
import { npmFinders } from "./npm/index.js";
import { pypiFinders } from "./pypi/index.js";
import type { Finder, RepoFinder, ScanResult, SecondStageFinder } from "./scan.js";
import { scan } from "./scan.js";
import { updateBotFinders } from "./update-bots/index.js";
import { workaroundFinder } from "./workarounds/index.js";

/** Every finder of the first stage, in the order the scan runs them. */
export const FINDERS: readonly (Finder | RepoFinder)[] = [
  ...npmFinders,
  ...pypiFinders,
  ...updateBotFinders,
  copiedCodeFinder,
];

/** Every finder of the second stage. */
export const SECOND_STAGE: readonly SecondStageFinder[] = [workaroundFinder];

/** Scans the checkout at `directory`, its root, with every finder. */
export function scanRepo(directory: string): Promise<ScanResult> {
  return scan({ directory, finders: FINDERS, secondStage: SECOND_STAGE });
}
