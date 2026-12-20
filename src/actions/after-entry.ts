import { afterAction } from "./after.js";
import { escapeMessage } from "./io.js";

try {
  const { pullRequest, traces, leftOut } = await afterAction(process.env, process.cwd());
  const written = traces.length === 1 ? "1 trace" : `${traces.length} traces`;
  const out = leftOut.length === 1 ? "1 entry" : `${leftOut.length} entries`;
  console.log(
    pullRequest === undefined
      ? `Heron wrote no trace and opened no pull request; ${out} left out. The run's summary lists them.`
      : `Heron opened ${pullRequest.url} with ${written}; ${out} left out.`,
  );
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.log(`::error::${escapeMessage(message)}`);
  process.exitCode = 1;
}
