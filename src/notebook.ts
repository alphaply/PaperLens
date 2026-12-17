import { Notice, problem } from "./config";
import { pageName, type Source } from "./pdf";
import type { Turn } from "./session";
import { button, el, imeGuard, input, overlay, row, status } from "./ui";
import { copyText } from "./readingView";
import { safeURL } from "./search";

const escape = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
export function pageLink(item: PaperItem, source: Source) {
  let group = 0;
  if (item.library?.libraryType === "group") {
    try {
      group = Number(Zotero.Groups?.getGroupIDFromLibraryID?.(item.libraryID));
    } catch {
      return "";
    }
  }
  if (item.library?.libraryType !== "user" && !(Number.isSafeInteger(group) && group > 0)) return "";
  if (!Number.isSafeInteger(source.pageIndex) || source.pageIndex < 0) return "";
  return (
    "zotero://open-pdf/" +
    (group ? "groups/" + group : "library") +
    "/items/" +
    encodeURIComponent(item.key) +
    "?page=" +
    (source.pageIndex + 1)
  );
}
export function transcript(turns: Turn[]) {
  return turns
    .filter((t) => t.done)
    .map((t) => {
      const urls = t.web
        ?.map((w) => safeURL(w.url))
        .filter(Boolean)
        .join("\n");
      const question = t.input || t.question;
      return [
        question.length > 100 || question.includes("\n") ? "## 提问\n\n" + question : "## " + question,
        t.selected?.text && t.input ? "> " + t.selected.text : "",
        t.answer,
        t.sources.length ? "发送材料 · " + t.sources.map(pageName).join("、") : "",
        urls,
      ]
        .filter(Boolean)
        .join("\n\n");
    })
    .join("\n\n---\n\n");
}
export function noteHTML(title: string, body: string, links: { url: string; name: string }[]) {
  const html = body
    .split("\n")
    .map((raw) => {
      const level = raw.match(/^#{1,5} /)?.[0];
      const tag = level ? "h" + Math.min(6, level.length) : raw.startsWith("> ") ? "blockquote" : "p";
      const text = escape(raw.slice(level?.length ?? (tag === "blockquote" ? 2 : 0))).replace(
        /\*\*([^*<>]+)\*\*/g,
        "<strong>$1</strong>",
      );
      return "<" + tag + ">" + (text || "<br>") + "</" + tag + ">";
    })
    .join("");
  const foot = links
    .filter((l) => /^zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/[\w-]+\?page=\d+$/.test(l.url))
    .map((l) => '<a href="' + escape(l.url) + '">' + escape(l.name) + "</a>")
    .join(" · ");
  return "<h2>" + escape(title) + "</h2>" + html + (foot ? "<p>已发送材料 · " + foot + "</p>" : "");
}
export async function exportFile(doc: Document, title: string, body: string) {
  if (typeof ChromeUtils === "undefined") {
    const link = doc.createElementNS("http://www.w3.org/1999/xhtml", "a") as HTMLAnchorElement;
    link.href = URL.createObjectURL(new Blob([body], { type: "text/markdown" }));
    link.download = title + ".md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return true;
  }
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const picker = new FilePicker();
  picker.init(Zotero.getMainWindow(), "导出 Markdown", picker.modeSave);
  picker.defaultString = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 90) + ".md";
  picker.appendFilter("Markdown", "*.md");
  const rv = await picker.show();
  if (rv !== picker.returnOK && rv !== picker.returnReplace) return false;
  await IOUtils.writeUTF8(picker.file, body);
  return true;
}

export function previewNote(
  doc: Document,
  item: PaperItem,
  label: string,
  content: string,
  sources: Source[],
  asExport = false,
) {
  const target = item.parentID ? (Zotero.Items.get(item.parentID) as PaperItem) : item;
  if (!target || !doc.documentElement) return;
  const identity = [item.libraryID, item.key, item.parentID, target.key].join("/");
  const group = item.library?.libraryType === "group";
  const previous = doc.activeElement as HTMLElement | null;
  const { outer, box } = overlay(doc, asExport ? "导出 Markdown" : "保存阅读笔记");
  box.classList.add("pl-notebook");
  const close = () => {
    outer.remove();
    if (previous?.isConnected) previous.focus();
  };
  const heading = target.getField("title") || item.attachmentFilename || "未命名文献";
  const title = input(box, "笔记标题", label + " · " + heading);
  const info = el(
    box,
    "div",
    (item.parentID ? "新建子笔记" : "新建独立笔记") +
      " · " +
      heading +
      (group ? "\n群组成员可能看到这份笔记。" : ""),
    "pl-meta",
  );
  if (group) info.classList.add("pl-error");
  const editor = el(box, "textarea");
  editor.setAttribute("aria-label", "笔记正文");
  const metadata = ["firstCreator", "date", "DOI"].map((k) => target.getField(k)).filter(Boolean);
  editor.value = [metadata.join(" · "), "纸镜 AI · " + new Date().toLocaleDateString(), content]
    .filter(Boolean)
    .join("\n\n");
  const links = Array.from(new Map(sources.map((s) => [s.pageIndex, s])).values()).map((s) => ({
    name: pageName(s),
    url: pageLink(item, s),
  }));
  const include = el(box, "label");
  const check = el(include, "input");
  check.type = "checkbox";
  check.checked = true;
  include.append(" 附 PDF 页码链接 · " + links.length + " 页");
  include.hidden = !links.length;
  const format = row(box);
  const contentDraft = editor.value;
  const structure = button(format, "追加阅读提纲", () => {
    editor.value +=
      "\n\n## 研究背景\n\n## 核心问题\n\n## 研究方法\n\n## 主要发现\n\n## 研究局限\n\n## 个人思考\n\n## 原文依据与页码\n";
    structure.disabled = true;
    editor.scrollTop = editor.scrollHeight;
    editor.focus();
  });
  button(format, "还原正文", () => {
    if (editor.readOnly || !doc.defaultView?.confirm("放弃对正文的修改，恢复初始内容？")) return;
    editor.value = contentDraft;
    structure.disabled = false;
  });
  const message = status(box);
  const actions = row(box);
  const data = () =>
    "# " +
    title.value.trim() +
    "\n\n" +
    editor.value.trim() +
    (check.checked && links.length
      ? "\n\n" + links.map((l) => (l.url ? "[" + l.name + "](" + l.url + ")" : l.name)).join(" · ")
      : "");
  button(actions, "取消", close);
  button(actions, "复制 Markdown", () => copyText(data(), message));
  const saveFile = button(
    actions,
    "导出 Markdown",
    async () => {
      try {
        if (await exportFile(doc, title.value, data())) message.textContent = "已导出 Markdown。";
      } catch {
        message.textContent = "导出失败，可复制 Markdown。";
      }
    },
    asExport ? "pl-primary" : "",
  );
  let busy = false;
  const write = button(
    actions,
    "保存到 Zotero",
    async () => {
      if (busy) return;
      try {
        if (!title.value.trim() || !editor.value.trim()) throw new Notice("请填写标题和正文。");
        const live: PaperItem = Zotero.Items.get(item.id);
        const parent: PaperItem = Zotero.Items.get(target.id);
        if (
          !live ||
          !parent ||
          live.deleted ||
          parent.deleted ||
          parent.libraryID !== live.libraryID ||
          [live.libraryID, live.key, live.parentID, parent.key].join("/") !== identity ||
          (live.parentID && !parent.isRegularItem()) ||
          !parent.isEditable()
        )
          throw new Notice("条目已变化或文库只读，请改用导出。");
        if (group && !doc.defaultView?.confirm("将新笔记写入群组库？成员可能看到内容。")) return;
        busy = true;
        write.disabled = true;
        const note = new Zotero.Item("note");
        note.libraryID = parent.libraryID;
        if (live.parentID) note.parentKey = parent.key;
        note.setNote(noteHTML(title.value.trim(), editor.value.trim(), check.checked ? links : []));
        await note.saveTx();
        message.textContent = "已保存到 Zotero。";
        write.textContent = "已保存";
        format.hidden = true;
        check.disabled = true;
        editor.readOnly = title.readOnly = true;
        actions.querySelector("button")!.textContent = "关闭";
      } catch (e) {
        busy = false;
        write.disabled = false;
        message.textContent =
          e instanceof Notice ? problem(e) : "笔记未能保存，请核对文库权限或导出 Markdown。";
      }
    },
    asExport ? "" : "pl-primary",
  );
  imeGuard(box, (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
    if (e.key === "Tab") {
      const fields = Array.from(box.querySelectorAll<HTMLElement>("input,textarea,button")).filter(
        (b) => !b.closest("[hidden]") && !b.hasAttribute("disabled"),
      );
      if (e.shiftKey && doc.activeElement === fields[0]) {
        e.preventDefault();
        fields.at(-1)?.focus();
      }
      if (!e.shiftKey && doc.activeElement === fields.at(-1)) {
        e.preventDefault();
        fields[0]?.focus();
      }
    }
  });
  (asExport ? saveFile : editor).focus();
}
