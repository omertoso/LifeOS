import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
const env = { ...process.env };
if (env.PLAYWRIGHT_PATH) env.PLAYWRIGHT_PATH = resolve(env.PLAYWRIGHT_PATH, "index.mjs");
execFileSync(process.execPath, ["../web/scripts/test-theme.mjs", new URL(process.argv[2]).origin], {
  env,
  stdio: "inherit",
});
