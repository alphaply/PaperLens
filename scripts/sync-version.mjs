import { readFileSync, writeFileSync } from "node:fs";
import { validateManifest, version } from "./package.mjs";

const path = "addon/manifest.json";
const manifest = JSON.parse(readFileSync(path, "utf8"));
manifest.version = version;
validateManifest(manifest);
writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
