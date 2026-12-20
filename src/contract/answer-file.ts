import { readFile } from "node:fs/promises";
import { Ajv2020 } from "ajv/dist/2020.js";
import { ANSWER_SCHEMA, type Answer, CONTRACT_VERSION } from "./answer.js";

/** An answer that cannot be taken: the run fails with it, and no pull request is opened. */
export class AnswerRefused extends Error {
  override readonly name = "AnswerRefused";
}

const validate = new Ajv2020({ strict: true, allErrors: true }).compile<Answer>(ANSWER_SCHEMA);

/** Reads the answer from its file, refusing one that is missing, not JSON or not in the form. */
export async function readAnswer(path: string): Promise<Answer> {
  if (path === "") throw new AnswerRefused("No answer file was given.");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
    throw new AnswerRefused(`The answer file ${path} cannot be read (${code}).`);
  }
  return parseAnswer(text);
}

/** Parses an answer, refusing one that is not JSON, or does not keep the answer form. */
export function parseAnswer(text: string): Answer {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new AnswerRefused(`The answer is not JSON: ${reason}`);
  }
  const version = (value as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version !== CONTRACT_VERSION) {
    throw new AnswerRefused(
      `The answer is written to the contract's version ${version}; this after action supports version ${CONTRACT_VERSION}.`,
    );
  }
  if (!validate(value)) {
    const problems = (validate.errors ?? []).map(
      (error) => `${error.instancePath || "the answer"} ${error.message ?? "is not in the form"}`,
    );
    throw new AnswerRefused(`The answer does not keep the answer form: ${problems.join("; ")}.`);
  }
  return value;
}

/** Refuses an answer written for another commit than the one scanned. */
export function checkCommit(answer: Answer, commit: string): void {
  if (answer.commit !== commit) {
    throw new AnswerRefused(
      `The answer is written for the commit ${answer.commit}, and the after action scanned ${commit}.`,
    );
  }
}
