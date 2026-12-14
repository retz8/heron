import type { Finder } from "../scan.js";
import { dependabotCapFinder } from "./dependabot.js";
import { renovateCapFinder } from "./renovate.js";

export { dependabotCapFinder, renovateCapFinder };

/** The update-bot finders: hold-backs in Renovate's and Dependabot's config. */
export const updateBotFinders: readonly Finder[] = [renovateCapFinder, dependabotCapFinder];
