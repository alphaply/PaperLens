import { cancellable, check } from "./ai/transport";
import { Notice } from "./config";
import { button, el, imeGuard, overlay, row, status } from "./ui";
export type Rect = { x: number; y: number; w: number; h: number };
export type Source = { pageIndex: number; label?: string; rect?: Rect };
export type ImagePart = Source & { url: string };
const full: Rect = { x: 0, y: 0, w: 1, h: 1 };
export function pageName(source: Source) {
  return (
    "PDF 第 " +
    (source.pageIndex + 1) +
    " 页" +
    (source.label && source.label !== String(source.pageIndex + 1) ? " · 文内 " + source.label : "") +
    (source.rect ? " · 框选" : "")
  );
}
export function geometry(width: number, height: number, rect: Rect, limit: number) {
  const { x, y, w, h } = rect;
  if (
    ![width, height, x, y, w, h].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    w <= 0 ||
    h <= 0 ||
    x < 0 ||
    y < 0 ||
    x + w > 1.000001 ||
    y + h > 1.000001
  )
    throw new Notice("请在页面内重新框选。");
  const scale = Math.min(
    7,
    limit / Math.max(width * w, height * h),
    Math.sqrt(4_000_000 / (width * w * height * h)),
  );
  return {
    scale,
    width: Math.max(1, Math.floor(width * w * scale)),
    height: Math.max(1, Math.floor(height * h * scale)),
    transform: [1, 0, 0, 1, -width * x * scale, -height * y * scale],
  };
}
// Zotero 10: the active view can be a reading-mode overlay. PDF.js lives
// inside the corresponding base split, in a second content compartment.
const unwrap = (v: any) => {
  if (!v) return v;
  if (typeof Components !== "undefined" && Components.utils?.waiveXrays)
    return Components.utils.waiveXrays(v);
  return v.wrappedJSObject ?? v;
};
export function locatePDF(reader: ReaderHost) {
  const internal = unwrap(reader._internalReader);
  const base = internal?._lastViewPrimary === false ? internal._secondaryView : internal?._primaryView;
  for (const candidate of [internal?._lastView, base, internal?._primaryView]) {
    const view = unwrap(candidate);
    const frame = unwrap(view?._iframeWindow ?? view?._iframe?.contentWindow);
    const app = frame?.PDFViewerApplication;
    if (app?.pdfDocument && app.pdfViewer)
      return { frame, view, app, pdf: app.pdfDocument, viewer: app.pdfViewer };
  }
}
export function documentGuard(reader: ReaderHost) {
  const id = reader.itemID;
  const initial = locatePDF(reader);
  return () => {
    if (reader.itemID !== id || initial?.pdf !== locatePDF(reader)?.pdf)
      throw new Notice("附件或 PDF 已切换，已停止。");
  };
}
export async function bounded<T>(work: Promise<T>, signal: AbortSignal, ms = 6000) {
  check(signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Notice("读取页面超时。")), ms);
  });
  try {
    return await cancellable(Promise.race([work, deadline]), signal);
  } finally {
    clearTimeout(timer);
  }
}
export function openPDF(reader: ReaderHost) {
  const ref = locatePDF(reader);
  if (!ref) throw new Notice("当前 PDF 尚未就绪，请等页面载入或改用选文。");
  const { frame, view, app, pdf, viewer } = ref;
  const id = reader.itemID;
  const pageIndex = viewer.currentPageNumber - 1;
  const count = Number(pdf.numPages ?? viewer.pagesCount ?? pageIndex + 1);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || !Number.isSafeInteger(count) || count <= pageIndex)
    throw new Notice("无法确定当前 PDF 页码。");
  const rotation = viewer.pagesRotation || 0;
  function verify(signal: AbortSignal) {
    check(signal);
    if (reader.itemID !== id || app.pdfDocument !== pdf || locatePDF(reader)?.pdf !== pdf)
      throw new Notice("附件或 PDF 已切换，已停止。");
  }
  function source(index: number): Source {
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new Notice("页码超出 PDF 范围。");
    let label: string | undefined;
    try {
      label =
        view._getPageLabel?.(index) ||
        viewer.getPageView?.(index)?.pageLabel ||
        (index === viewer.currentPageNumber - 1 ? viewer.currentPageLabel : undefined);
    } catch {
      /* Physical page numbers remain available without labels. */
    }
    return { pageIndex: index, label: typeof label === "string" ? label.slice(0, 48) : undefined };
  }
  // Cross only plain options via cloneInto. Native canvases, contexts and
  // PDFPageViewport objects must stay in the PDF.js frame, including after await.
  function options(data: object): any {
    if (typeof Components === "undefined" || !Components.utils?.cloneInto) return data;
    return unwrap(Components.utils.cloneInto(data, frame));
  }
  async function getPage(index: number, signal: AbortSignal) {
    verify(signal);
    const meta = source(index);
    const page = unwrap(await bounded(pdf.getPage(index + 1), signal));
    verify(signal);
    async function render(signal: AbortSignal, rect?: Rect, limit = 2200): Promise<ImagePart> {
      verify(signal);
      const angle = ((page.rotate || 0) + rotation + 360) % 360;
      const viewport = (scale: number) => unwrap(page.getViewport(options({ scale, rotation: angle })));
      const base = viewport(1);
      const g = geometry(base.width, base.height, rect ?? full, limit);
      const canvas = unwrap(frame.document.createElement("canvas")) as HTMLCanvasElement;
      canvas.width = g.width;
      canvas.height = g.height;
      let task: any;
      try {
        const ctx = unwrap(canvas.getContext("2d"));
        if (!ctx) throw new Notice("无法创建页面画布。");
        const args = options({ transform: g.transform, background: "white" });
        args.canvas = canvas;
        args.canvasContext = ctx;
        args.viewport = viewport(g.scale);
        try {
          task = unwrap(page.render(args));
          await bounded(task.promise, signal, 12000);
        } catch {
          try {
            task?.cancel?.();
          } catch {
            /* already released */
          }
          verify(signal);
          // If PDF.js rejected offscreen rendering, reuse only the fully
          // rendered canvas of this physical page. Use bitmap, not CSS pixels.
          const live = viewer.getPageView?.(index);
          const bitmap = live?.canvas;
          if (
            !bitmap?.width ||
            !bitmap.height ||
            live.renderingState !== 3 ||
            (viewer.pagesRotation || 0) !== rotation ||
            (live.pdfPage && live.pdfPage !== page)
          )
            throw new Notice("页面渲染失败，请等目标页显示完整后再试。");
          const { x, y, w, h } = rect ?? full;
          ctx.drawImage(
            bitmap,
            bitmap.width * x,
            bitmap.height * y,
            bitmap.width * w,
            bitmap.height * h,
            0,
            0,
            g.width,
            g.height,
          );
        }
        verify(signal);
        const url = canvas.toDataURL("image/jpeg", 0.92);
        if (!url.startsWith("data:image/jpeg;") || url.length > 16_000_000)
          throw new Notice("页面图过大或无法导出，请框选。");
        return { ...meta, url, rect };
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    return { ...meta, page, render };
  }
  async function charData(index: number, signal: AbortSignal) {
    verify(signal);
    source(index);
    const data = view._pdfPages?.[index]?.chars
      ? view._pdfPages[index]
      : unwrap(await bounded(pdf.getPageData(options({ pageIndex: index })), signal, 3000));
    verify(signal);
    return data;
  }
  async function text(index: number, signal: AbortSignal): Promise<string> {
    verify(signal);
    source(index);
    let result = "";
    if (pdf.getPageData || view._pdfPages?.[index]?.chars) {
      try {
        const data = await charData(index, signal);
        const chars = data?.chars;
        for (let i = 0; i < Math.min(chars?.length ?? 0, 24000) && result.length < 24000; i++) {
          const ch = chars[i];
          const value = ch.c || ch.u;
          if (!ch.ignorable && typeof value === "string")
            result += value + (ch.paragraphBreakAfter || ch.lineBreakAfter ? "\n" : ch.spaceAfter ? " " : "");
        }
      } catch {
        verify(signal);
      }
    }
    if (!result.trim()) {
      const { page } = await getPage(index, signal);
      const data = unwrap(await bounded(page.getTextContent(), signal, 2500));
      verify(signal);
      for (let i = 0; i < Math.min(data.items.length, 24000) && result.length < 24000; i++) {
        const part = data.items[i];
        if (typeof part.str === "string") result += part.str + (part.hasEOL ? "\n" : " ");
      }
    }
    return result
      .slice(0, 24000)
      .replace(/[\x00-\x08\x0b-\x1f]+/g, " ")
      .replace(/[ \t]+/g, " ")
      .trim();
  }
  return { pageIndex, count, getPage, text, source, verify, charData };
}
export async function currentPage(reader: ReaderHost, signal = new AbortController().signal) {
  const pdf = openPDF(reader);
  return pdf.getPage(pdf.pageIndex, signal);
}
export function preview(
  doc: Document,
  image: ImagePart,
  signal: AbortSignal,
  crop = false,
): Promise<Rect | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const { outer, box } = overlay(doc, pageName(image));
    const stage = el(box, "div");
    stage.style.cssText =
      "position:relative;width:fit-content;max-width:100%;margin:auto;touch-action:none;user-select:none";
    const picture = el(stage, "img");
    picture.src = image.url;
    picture.alt = pageName(image);
    picture.draggable = false;
    picture.style.cssText =
      "display:block;max-width:100%;max-height:68vh;" + (crop ? "cursor:crosshair" : "");
    const note = status(box);
    function close(rect?: Rect) {
      signal.removeEventListener("abort", abort);
      outer.remove();
      resolve(rect);
    }
    const abort = () => close();
    signal.addEventListener("abort", abort, { once: true });
    imeGuard(outer, (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    });
    const actions = row(box);
    button(actions, crop ? "取消" : "关闭", () => close()).focus();
    if (!crop) return;
    note.textContent = "在图中拖出矩形，确认后仅加入框选区域。";
    const marker = el(stage, "div");
    marker.style.cssText =
      "position:absolute;background:var(--pl-subtle);outline:2px solid var(--pl-accent);pointer-events:none";
    let start: [number, number] | undefined, selected: Rect | undefined;
    const confirm = button(actions, "加入框选", () => close(selected), "pl-primary");
    confirm.disabled = true;
    const point = (e: PointerEvent): [number, number] => {
      const b = picture.getBoundingClientRect();
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      return [clamp((e.clientX - b.left) / b.width), clamp((e.clientY - b.top) / b.height)];
    };
    picture.onpointerdown = (e) => {
      picture.setPointerCapture(e.pointerId);
      start = point(e);
      confirm.disabled = true;
      marker.hidden = true;
    };
    picture.onpointermove = (e) => {
      if (!start) return;
      const [x, y] = point(e);
      selected = {
        x: Math.min(start[0], x),
        y: Math.min(start[1], y),
        w: Math.abs(start[0] - x),
        h: Math.abs(start[1] - y),
      };
      const pct = (n: number) => 100 * n + "%";
      marker.hidden = false;
      Object.assign(marker.style, {
        left: pct(selected.x),
        top: pct(selected.y),
        width: pct(selected.w),
        height: pct(selected.h),
      });
      confirm.disabled = selected.w < 0.01 || selected.h < 0.01;
    };
    picture.onpointerup = picture.onpointercancel = () => {
      start = undefined;
    };
  });
}
