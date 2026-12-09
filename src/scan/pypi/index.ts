import type { Finder } from "../scan.js";
import { pypiCapFinder } from "./caps.js";
import { pypiOverrideFinder } from "./overrides.js";

export { pypiCapFinder, pypiOverrideFinder };

/** The PyPI finders: caps and constraints, and overrides. */
export const pypiFinders: readonly Finder[] = [pypiOverrideFinder, pypiCapFinder];
