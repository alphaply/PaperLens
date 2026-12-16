import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const releases = "https://github.com/alphaply/PaperLens/releases";
const filename = (v) => `PaperLens-${v}.xpi`;

// npm version --no-git-tag-version X.Y.Z also syncs the lockfile and addon manifest.
export const { version } = JSON.parse(readFileSync("package.json", "utf8"));
assert.match(version, /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/, "Expected X.Y.Z");
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
assert.equal(lock.version, version, "package-lock.json version");
assert.equal(lock.packages[""].version, version, "package-lock.json root package version");

export const target = "dist/" + filename(version);
export const updateTarget = "dist/updates.json";
export const entries = [
  "manifest.json",
  "bootstrap.js",
  "preferences.xhtml",
  "icon.svg",
  "locale/en-US/paperlens.ftl",
  "locale/zh-CN/paperlens.ftl",
];

export function validateManifest(manifest) {
  assert.equal(manifest.manifest_version, 2, "manifest_version");
  assert.ok(typeof manifest.name === "string" && manifest.name.trim(), "name");
  const app = manifest.applications?.zotero;
  // Zotero 10.0.10 Extension.sys.mjs rejects these omissions before loading bootstrap.js.
  for (const key of ["id", "update_url", "strict_max_version"]) {
    assert.ok(app?.[key], `applications.zotero.${key} not provided`);
  }
  assert.equal(app.id, "paperlens@paperlens.local", "applications.zotero.id");
  assert.equal(app.update_url, releases + "/latest/download/updates.json", "update_url");
  assert.equal(app.strict_min_version, "10.0", "strict_min_version");
  assert.equal(app.strict_max_version, "10.0.*", "strict_max_version");
  assert.equal(manifest.version, version, "manifest version must match package.json");
}

// AddonUpdateChecker.sys.mjs looks up addons[id].updates and applications.zotero.
export function createUpdates(manifest, archive) {
  const { id, strict_min_version, strict_max_version } = manifest.applications.zotero;
  const { version } = manifest;
  const update = {
    version,
    applications: { zotero: { strict_min_version, strict_max_version } },
    update_link: `${releases}/download/v${version}/${filename(version)}`,
    update_hash: "sha256:" + createHash("sha256").update(archive).digest("hex"),
  };
  return { addons: { [id]: { updates: [update] } } };
}

export function validateUpdates(updates, manifest, archive) {
  assert.deepEqual(updates, createUpdates(manifest, archive));
}
