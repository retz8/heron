import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type Material, prepareMaterial } from "../contract/material.js";
import { parsePaths } from "../contract/paths.js";
import { type Env, input, setOutputs } from "./io.js";

/** What the before action put out: the files it wrote, outside the checkout. */
export interface BeforeOutput {
  readonly prompt: string;
  readonly schema: string;
  readonly material: Material;
}

/**
 * The before action: checks the run's paths, scans the checkout at `directory`, and writes the
 * prompt and the answer form's schema to files outside the checkout, giving their paths as its
 * outputs.
 */
export async function beforeAction(env: Env, directory: string): Promise<BeforeOutput> {
  const material = await prepareMaterial(directory, parsePaths(input(env, "paths")));
  const base = resolve(env.RUNNER_TEMP || tmpdir());
  const out = await mkdtemp(join(base, "heron-material-"));
  const fromCheckout = relative(resolve(directory), out);
  if (fromCheckout === "" || (!fromCheckout.startsWith("..") && !isAbsolute(fromCheckout))) {
    throw new Error(`The material would be written inside the checkout, at ${out}.`);
  }
  const prompt = join(out, "prompt.md");
  const schema = join(out, "answer.schema.json");
  await writeFile(prompt, material.prompt, "utf8");
  await writeFile(schema, material.schema, "utf8");
  await setOutputs(env, { prompt, schema });
  return { prompt, schema, material };
}
