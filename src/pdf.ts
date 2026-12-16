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
// Isolate reader internals here. Keep the selected PDF and physical page fixed during preview.
export async function currentPage(reader: ReaderHost) {
  const internal = reader._internalReader;
  const view = internal?._lastView ?? internal?._primaryView;
  const frame = view?._iframeWindow;
  const app = frame?.PDFViewerApplication;
  const pdf = app?.pdfDocument;
  const viewer = app?.pdfViewer;
  if (!pdf || !viewer) throw new Notice("当前 PDF 尚未就绪，请等页面载入或改用选文。");
  const pageIndex = viewer.currentPageNumber - 1;
  const label = view._getPageLabel?.(pageIndex) || viewer.currentPageLabel || undefined;
  const rotation = viewer.pagesRotation || 0;
  const page = await pdf.getPage(pageIndex + 1);
  const angle = ((page.rotate || 0) + rotation + 360) % 360;
  // PDF.js runs in a content frame. Only cross the compartment with plain
  // serializable options, retaining the native viewport and canvas objects.
  const inFrame = (value: object) => {
    if (typeof Components === "undefined" || !Components.utils?.cloneInto) return value;
    const copy = Components.utils.cloneInto(value, frame);
    return Components.utils.waiveXrays(copy);
  };
  const viewport = page.getViewport(inFrame({ scale: 1, rotation: angle }));
  async function render(signal: AbortSignal, rect?: Rect, limit = 2200): Promise<ImagePart> {
    if (signal.aborted || app.pdfDocument !== pdf) throw new Notice("页面已关闭或替换，请重新选择。");
    const g = geometry(viewport.width, viewport.height, rect ?? full, limit);
    const canvas = frame.document.createElement("canvas") as HTMLCanvasElement;
    canvas.width = g.width;
    canvas.height = g.height;
    const options = inFrame({ transform: g.transform, background: "white" });
    Object.assign(options, {
      canvasContext: canvas.getContext("2d"),
      viewport: page.getViewport(inFrame({ scale: g.scale, rotation: angle })),
    });
    const task = page.render(options);
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await task.promise;
      const url = canvas.toDataURL("image/jpeg", 0.94);
      if (!url.startsWith("data:image/jpeg;")) throw new Notice("无法导出页面图。");
      return { url, pageIndex, label, rect };
    } finally {
      signal.removeEventListener("abort", cancel);
      canvas.width = canvas.height = 0;
    }
  }
  return { pageIndex, label, render };
}
export function preview(
  doc: Document,
  image: ImagePart,
  signal: AbortSignal,
  crop = false,
): Promise<Rect | undefined> {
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
