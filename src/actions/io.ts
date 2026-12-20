import { appendFile } from "node:fs/promises";

/** The environment an action runs in: GitHub's variables and the action's inputs. */
export type Env = Readonly<Record<string, string | undefined>>;

/** An action's input, as GitHub passes it: `INPUT_` and its name in capitals. */
export function input(env: Env, name: string): string {
  return env[`INPUT_${name.replaceAll(" ", "_").toUpperCase()}`] ?? "";
}

/** Sets an action's outputs in the file GitHub names; does nothing outside GitHub. */
export async function setOutputs(env: Env, outputs: Readonly<Record<string, string>>) {
  const file = env.GITHUB_OUTPUT;
  if (file === undefined || file === "") return;
  let text = "";
  for (const [name, value] of Object.entries(outputs)) {
    const delimiter = `heron_${name}_${Math.random().toString(36).slice(2)}`;
    text += `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
  }
  await appendFile(file, text, "utf8");
}

/** A workflow command's message, escaped as GitHub reads it. */
export function escapeMessage(message: string): string {
  return message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}
