import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { zipSync } from "fflate";
import { createUpdates, entries, target, updateTarget, validateManifest } from "./package.mjs";

const bundle = await build({
  entryPoints: ["src/bootstrap.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  write: false,
  charset: "utf8",
  legalComments: "none",
});
const files = Object.fromEntries(
  entries.map((path) => [
    path,
    path === "bootstrap.js" ? bundle.outputFiles[0].contents : readFileSync("addon/" + path),
  ]),
);
const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
validateManifest(manifest);
const archive = zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) });
const updates = createUpdates(manifest, archive);
mkdirSync("dist", { recursive: true });
writeFileSync(target, archive);
writeFileSync(updateTarget, JSON.stringify(updates, null, 2) + "\n");
console.log(target, updateTarget);
