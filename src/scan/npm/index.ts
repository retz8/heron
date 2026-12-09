import type { Finder } from "../scan.js";
import { npmCapFinder } from "./caps.js";
import { npmOverrideFinder } from "./overrides.js";
import { npmPatchFinder } from "./patches.js";

export type { PatchFacts } from "./patches.js";
export { npmCapFinder, npmOverrideFinder, npmPatchFinder };

/** The npm finders: patches, overrides and caps. */
export const npmFinders: readonly Finder[] = [npmPatchFinder, npmOverrideFinder, npmCapFinder];
