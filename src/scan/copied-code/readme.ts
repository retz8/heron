import { compareText } from "../checkout.js";
import { baseName, dirName } from "../paths.js";

/** Whether a file is a README: its name starts with `README`, with case ignored. */
export function isReadme(file: string): boolean {
  return baseName(file).toLowerCase().startsWith("readme");
}

/** The README a directory's origin is written in when none is there: `README.md`. */
export const NEW_README = "README.md";

/**
 * The README of a directory's top a trace is written in: `README.md`, with case ignored, when
 * there is one, and otherwise the first README by name in byte order; undefined when the
 * directory has none.
 */
export function readmeToWrite(files: readonly string[], dir: string): string | undefined {
  const readmes = files
    .filter((file) => dirName(file) === dir && isReadme(file))
    .sort((a, b) => compareText(baseName(a), baseName(b)));
  return (
    readmes.find((file) => baseName(file).toLowerCase() === NEW_README.toLowerCase()) ?? readmes[0]
  );
}
