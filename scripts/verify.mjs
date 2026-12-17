import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { entries, target, updateTarget, validateManifest, validateUpdates } from "./package.mjs";

const archive = readFileSync(target);
const files = unzipSync(archive);
assert.deepEqual(Object.keys(files).sort(), entries.slice().sort());
for (const file of entries) assert.ok(files[file].length, file);
const manifest = JSON.parse(strFromU8(files["manifest.json"]));
validateManifest(manifest);
assert.deepEqual(manifest, JSON.parse(readFileSync("addon/manifest.json", "utf8")));
validateUpdates(JSON.parse(readFileSync(updateTarget, "utf8")), manifest, archive);
const scope = {};
const code = strFromU8(files["bootstrap.js"]);
for (const anchor of [
  "WebDAV · 手动同步配置",
  "/PaperLens/settings.v1.json",
  "预览并拉取",
  "预览并上传",
  "registerSection",
  "renderTextSelectionPopup",
  "pl-chat",
  "pl-history",
  "pl-palette",
  "pl-notebook",
  "paperlens-history-v1-",
  "zotero://open-pdf/",
  "新建临时会话",
  "从此处分支",
  "pl-proof",
  "加当前页",
  "纸镜对话",
  "renderToolbar",
  ".toolbar .end .custom-sections",
  "pl-reader-tools",
  "pl-reader-action",
  "pl-waiting",
  "pl-thinking-text",
  "pl-translation-effort",
  "pl-selection-thinking",
  "reasoning_content",
  "pl-partial",
  "pl-markdown",
  "paperlens-progress",
  "https://api.exa.ai/search",
  "https://api.tavily.com/search",
  "pl-context-window",
  "getPageData",
  "pl-note-all",
  "pl-toast-track",
  "pl-research",
  "pl-tag-list",
  "pl-comparison",
  "https://api.crossref.org/works",
  "getFullText",
]) {
  assert.ok(code.includes(anchor), "Missing feature in bundled bootstrap: " + anchor);
}
runInNewContext(code, scope, { timeout: 2000 });
for (const method of [
  "startup",
  "shutdown",
  "install",
  "uninstall",
  "onMainWindowLoad",
  "onMainWindowUnload",
])
  assert.equal(typeof scope[method], "function", method);
console.log(target, entries.length + " files", updateTarget, createHash("sha256").update(archive).digest("hex"));
