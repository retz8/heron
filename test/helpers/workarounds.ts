import type { Item, ScanResult, WorkaroundFacts } from "../../src/index.js";
import {
  copiedCodeFinder,
  npmFinders,
  pypiFinders,
  scan,
  updateBotFinders,
  workaroundFinder,
} from "../../src/index.js";
import { type Files, makeRepo } from "./repo.js";

/** Scans a repo holding `files` with every finder, its `origin` at `github.com/own/repo`. */
export async function scanAll(
  files: Files,
  origin: string | null = "https://github.com/own/repo.git",
): Promise<ScanResult> {
  const repo = await makeRepo(files);
  if (origin !== null) repo.git("remote", "add", "origin", origin);
  return scan({
    directory: repo.root,
    finders: [...npmFinders, ...pypiFinders, ...updateBotFinders, copiedCodeFinder],
    secondStage: [workaroundFinder],
  });
}

export const lines = (...text: string[]) => `${text.join("\n")}\n`;
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

export const workarounds = (result: ScanResult) =>
  result.items.filter((item) => item.kind === "workaround");

/** The workarounds found, each as `file:key`. */
export const found = (result: ScanResult) =>
  workarounds(result).map((item) => `${item.file}:${item.identity.key}`);

export const factsOf = (item: Item | undefined) =>
  item?.facts as unknown as WorkaroundFacts | undefined;

/** The comment text of every spot of every workaround found. */
export const texts = (result: ScanResult) =>
  workarounds(result).flatMap((item) => factsOf(item)?.spots.map((spot) => spot.comment) ?? []);

/** The written links of the one item of a kind with this key. */
export const linksOf = (result: ScanResult, key: string) =>
  result.items.find((item) => item.identity.key === key)?.links;
