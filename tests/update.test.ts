import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const { createUpdates, target, updateTarget, validateManifest, validateUpdates } =
  await import(new URL("../scripts/package.mjs", import.meta.url).href);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const manifest = JSON.parse(readFileSync("addon/manifest.json", "utf8"));
const id = "paperlens@paperlens.local";
const releases = "https://github.com/alphaply/PaperLens/releases";
const compatibility = { strict_min_version: "10.0", strict_max_version: "10.0.*" };

test("Zotero 10.0.10 rejects the readable 0.1.0 manifest without update_url", () => {
  // Reproduce the old manifest even on a clean checkout without the original XPI.
  const legacy = structuredClone(manifest);
  legacy.version = "0.1.0";
  legacy.applications.zotero.strict_max_version = "10.*";
  delete legacy.applications.zotero.update_url;
  const zip = zipSync({ "manifest.json": strToU8(JSON.stringify(legacy)) });
  const parsed = JSON.parse(strFromU8(unzipSync(zip)["manifest.json"]));
  assert.throws(() => validateManifest(parsed), /applications\.zotero\.update_url not provided/);
});

test("install manifest pins the update endpoint, stable ID and Zotero 10.0.x range", () => {
  validateManifest(manifest);
  assert.equal(manifest.version, version);
  assert.equal(manifest.manifest_version, 2);
  assert.deepEqual(manifest.applications.zotero, {
    id,
    update_url: releases + "/latest/download/updates.json",
    ...compatibility,
  });
  assert.equal(target, `dist/PaperLens-${version}.xpi`);
  assert.equal(updateTarget, "dist/updates.json");
  for (const [key, value] of [
    ["id", "renamed@paperlens.local"],
    ["update_url", ""],
    ["update_url", releases + "/download/v0.1.0/updates.json"],
    ["strict_min_version", "10.*"],
    ["strict_max_version", "10.*"],
  ]) {
    const invalid = structuredClone(manifest);
    invalid.applications.zotero[key] = value;
    assert.throws(() => validateManifest(invalid), new RegExp(key));
  }
  assert.throws(() => validateManifest({ ...manifest, manifest_version: 3 }), /manifest_version/);
  assert.throws(() => validateManifest({ ...manifest, version: "0.1.0" }), /manifest version/);
});

test("an installed build can discover the next patch by ID and verify the download", () => {
  // Model a future release. The rejected 0.1.0 package cannot initiate an update.
  const installed = manifest.applications.zotero;
  const [major, minor, patch] = version.split(".");
  const next = `${major}.${minor}.${Number(patch) + 1}`;
  const future = { ...manifest, version: next };
  const archive = zipSync({ "manifest.json": strToU8(JSON.stringify(future)) });
  const feed = createUpdates(future, archive);
  const url = `${releases}/download/v${next}/PaperLens-${next}.xpi`;
  const updates = JSON.parse(JSON.stringify(feed)).addons[installed.id].updates;
  assert.deepEqual(updates, [
    {
      version: next,
      applications: { zotero: compatibility },
      update_link: url,
      update_hash: "sha256:" + createHash("sha256").update(archive).digest("hex"),
    },
  ]);
  validateUpdates(feed, future, archive);
});

test("update verification rejects wrong IDs, incompatible feeds, stale links and modified bytes", () => {
  const archive = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) });
  const feed = createUpdates(manifest, archive);
  const [entry] = feed.addons[id].updates;
  for (const change of [
    { version: "0.1.0" },
    { applications: { gecko: compatibility } },
    { applications: { zotero: { ...compatibility, strict_max_version: "10.*" } } },
    { update_link: releases + "/latest/download/" + target.split("/").pop() },
    { update_hash: entry.update_hash.toUpperCase() },
    { uninstall: true },
  ]) {
    const bad = { addons: { [id]: { updates: [{ ...entry, ...change }] } } };
    assert.throws(() => validateUpdates(bad, manifest, archive), assert.AssertionError);
  }
  const wrongID = { addons: { other: feed.addons[id] } };
  assert.throws(() => validateUpdates(wrongID, manifest, archive), assert.AssertionError);
  archive[0] ^= 1;
  assert.throws(() => validateUpdates(feed, manifest, archive), assert.AssertionError);
});
