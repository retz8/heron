import { beforeAction } from "./before.js";
import { escapeMessage } from "./io.js";

try {
  const { material } = await beforeAction(process.env, process.cwd());
  const where = material.paths.length === 0 ? "the whole repository" : material.paths.join(", ");
  const items = material.items === 1 ? "1 item" : `${material.items} items`;
  console.log(`Heron's material for ${material.commit}: ${items} of the scan under ${where}.`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.log(`::error::${escapeMessage(message)}`);
  process.exitCode = 1;
}
