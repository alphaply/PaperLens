import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const tests = readdirSync("tests", { recursive: true })
  .filter((file) => file.endsWith(".test.ts"))
  .sort()
  .map((file) => "tests/" + file);
if (!tests.length) throw Error("No tests found");
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...tests], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
