export type PdfShareResult = "shared" | "downloaded" | "cancelled" | "printed";
export type ShareDocumentFormat = "pdf" | "image";

export type DocumentShareInfo = {
  partyName?: string | null;
  dateLabel?: string | null;
  fallbackTitle?: string;
};

/** Converts a date to the file-name form dd-mm-yyyy. */
export function normalizeShareDate(value?: string | null): string {
  const text = String(value ?? "").trim();
  if (!text || text === "—") return "";
  let match = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(text);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  match = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(text);
  if (match) return `${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}-${match[3]}`;
  return text.replace(/\//g, "-");
}

/** Builds the shared PDF file name as "customer name - dd-mm-yyyy". */
export function buildDocumentShareFilename(partyName?: string | null, dateLabel?: string | null, fallbackTitle?: string): string {
  const party = String(partyName ?? "").trim().replace(/^—+$/, "");
  const date = normalizeShareDate(dateLabel);
  const raw = [party, date].filter(Boolean).join(" - ") || fallbackTitle || "Document";
  return raw.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || "Document";
}

/**
 * The A4 print stylesheet shared by the print window and the PDF export so a
 * shared document looks exactly like its printed form: clean document layout,
 * official header, no modal chrome and no action buttons.
 */
const A4_PRINT_CSS =
  "@page{size:A4;margin:12mm}" +
  "*{box-sizing:border-box!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}" +
  "html,body{margin:0!important;padding:0!important;width:100%!important;background:#fff!important;color:#111!important}" +
  "body{font-family:'Times New Roman',serif;font-size:11pt;line-height:1.45}" +
  "table{width:100%!important;border-collapse:collapse!important;table-layout:fixed!important;display:table!important}" +
  "thead{display:table-header-group!important}tbody{display:table-row-group!important}tfoot{display:table-footer-group!important}tr{display:table-row!important;break-inside:avoid}" +
  "th,td{display:table-cell!important;padding:4px 6px!important;font-size:10.5pt!important;line-height:1.35!important;overflow-wrap:break-word!important;word-break:normal!important;white-space:normal!important}" +
  "th.inv-num,td.inv-num{white-space:nowrap!important;overflow-wrap:normal!important;word-break:normal!important;font-variant-numeric:tabular-nums!important}" +
  "img{max-width:100%;height:auto}" +
  ".document-detail-lines,.table-wrap{max-height:none!important;height:auto!important;overflow:visible!important}" +
  ".catalog-modal,.party-statement-modal{position:static!important;inset:auto!important;width:100%!important;min-width:0!important;max-width:none!important;max-height:none!important;height:auto!important;overflow:visible!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;box-shadow:none!important;transform:none!important}" +
  ".erp-print-document{width:100%!important;max-width:100%!important;padding:8px 14px 16px!important;font-size:10.5pt!important;line-height:1.4!important}" +
  ".erp-print-document .inv-doc-brand img{height:44px!important;width:180px!important;max-height:44px!important}" +
  ".erp-print-document .inv-doc-meta-row>div{width:auto!important;min-width:0!important}" +
  ".company-print-header{display:flex!important;margin:0 0 10px!important;min-height:0!important}" +
  ".company-print-header img{max-width:170px!important;max-height:74px!important;width:auto!important;height:auto!important}" +
  ".catalog-actions,.catalog-form-actions,.invoice-print-actions,.voucher-match-panel,.catalog-form,.catalog-filters,.document-detail-actions,.document-detail-related,.notice{display:none!important}" +
  ".document-detail-heading{position:static!important;display:flex!important;justify-content:space-between!important;align-items:flex-start!important;width:100%!important;max-width:100%!important;background:transparent!important;z-index:auto!important;margin-bottom:10px!important}" +
  ".document-detail-meta{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:6px 10px!important;width:100%!important;max-width:100%!important;margin-bottom:8px!important}" +
  ".document-detail-meta>div{min-width:0!important;break-inside:avoid}" +
  ".document-detail-meta .full{grid-column:1/-1!important}" +
  ".document-detail-total{display:flex!important;align-items:center!important;justify-content:space-between!important;width:100%!important;max-width:100%!important;margin-top:10px!important;padding:6px 10px!important;break-inside:avoid}" +
  ".document-detail-lines,.table-wrap{width:100%!important;max-width:100%!important;min-width:0!important;display:block!important;position:static!important}" +
  "h3{width:auto!important;max-width:100%!important;break-after:avoid;margin:10px 0 4px!important}";

/**
 * Prefix every rule selector with `scope` so the print stylesheet only affects
 * the offscreen export container and never the visible page. `html`/`body` and
 * `@page` rules are dropped — the container's own inline styles provide the
 * page box (A4 width, margins, white background, document font).
 */
function scopeCssForA4(css: string, scope: string): string {
  return css.replace(/([^{}]+)\{([^{}]*)\}/g, (match, rawSelector: string, body: string) => {
    const selector = rawSelector.trim();
    if (!selector || selector.startsWith("@")) return match;
    const scoped = selector
      .split(",")
      .map((part) => {
        const piece = part.trim();
        if (!piece || piece === "html" || piece === "body") return "";
        if (piece === "*") return `${scope} *`;
        return `${scope} ${piece}`;
      })
      .filter(Boolean);
    return scoped.length ? `${scoped.join(", ")}{${body}}` : "";
  });
}

/** Share a PDF blob through the native share sheet when available, else download it. */
async function sharePdfFile(pdf: Blob, filename: string): Promise<PdfShareResult> {
  const cleanName = filename.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || "Document";
  const safeName = cleanName.toLowerCase().endsWith(".pdf") ? cleanName : cleanName + ".pdf";
  const file = new File([pdf], safeName, { type: "application/pdf" });
  const shareNavigator = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean; share?: (data: ShareData) => Promise<void> };
  if (shareNavigator.share && shareNavigator.canShare?.({ files: [file] }) === true) {
    try {
      await shareNavigator.share({ files: [file], title: safeName.replace(/\.pdf$/i, "") });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // fall through to download when sharing fails for any other reason
    }
  }
  const url = URL.createObjectURL(pdf);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "downloaded";
}

/** Share a PNG blob through the native share sheet when available, else download it. */
async function shareImageFile(png: Blob, filename: string): Promise<PdfShareResult> {
  const cleanName = filename.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || "Document";
  const safeName = cleanName.toLowerCase().endsWith(".png") ? cleanName : cleanName + ".png";
  const file = new File([png], safeName, { type: "image/png" });
  const shareNavigator = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean; share?: (data: ShareData) => Promise<void> };
  if (shareNavigator.share && shareNavigator.canShare?.({ files: [file] }) === true) {
    try {
      await shareNavigator.share({ files: [file], title: safeName.replace(/\.png$/i, "") });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // fall through to download when sharing fails for any other reason
    }
  }
  const url = URL.createObjectURL(png);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "downloaded";
}

function canvasPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not encode image")), "image/png"));
}

const A4_PDF_SCOPE = "erp-pdf-a4-root";
const A4_PDF_WIDTH_PX = 794; // A4 width at 96dpi
const A4_PDF_MARGIN_PX = 40; // ~12mm page margin

/**
 * Render a document view in its printed A4 form (not a screenshot of the
 * on-screen modal) and return the full-resolution canvas. The same canvas
 * feeds both PDF pages and the PNG share option, so both formats match.
 */
async function renderA4Canvas(element: HTMLElement): Promise<HTMLCanvasElement> {
  await document.fonts.ready;
  const clone = element.cloneNode(true) as HTMLElement;
  try { copyComputedStyles(element, clone, true); } catch { /* keep the clone's own inline styles */ }
  clone.querySelectorAll(".invoice-print-actions, .catalog-actions, .catalog-form-actions, .document-detail-actions, button").forEach((node) => node.remove());
  clone.querySelectorAll(".document-detail-lines, .table-wrap").forEach((node) => {
    const block = node as HTMLElement;
    block.style.maxHeight = "none"; block.style.height = "auto"; block.style.overflow = "visible";
  });
  clone.classList.add("erp-print-document");
  await inlineImageSources(clone);
  const container = document.createElement("div");
  container.className = A4_PDF_SCOPE;
  Object.assign(container.style, {
    position: "fixed", left: "-20000px", top: "0", width: `${A4_PDF_WIDTH_PX}px`, padding: `${A4_PDF_MARGIN_PX}px`, margin: "0",
    boxSizing: "border-box", background: "#ffffff", color: "#111111",
    fontFamily: "'Times New Roman', serif", fontSize: "11pt", lineHeight: "1.45"
  } as Partial<CSSStyleDeclaration>);
  const styleEl = document.createElement("style");
  styleEl.textContent = scopeCssForA4(A4_PRINT_CSS, `.${A4_PDF_SCOPE}`);
  container.appendChild(styleEl);
  container.appendChild(clone);
  document.body.appendChild(container);
  try {
    await Promise.all(Array.from(container.querySelectorAll("img")).map((img) =>
      img.complete ? Promise.resolve() : new Promise<void>((resolve) => { img.onload = () => resolve(); img.onerror = () => resolve(); })
    ));
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
    // The scoped print stylesheet has now been applied by the browser to `clone`,
    // so its computed layout is the printed A4 layout. Flatten those resolved
    // styles as inline styles onto a detached copy: the serialized fragment is
    // then fully self-contained and never depends on a <style> tag being honored
    // inside the SVG foreignObject while rasterizing.
    const flat = clone.cloneNode(true) as HTMLElement;
    copyComputedStyles(clone, flat, false);
    const scale = 2;
    const width = A4_PDF_WIDTH_PX * scale;
    const cssHeight = Math.max(1, container.offsetHeight);
    const outputHeight = Math.ceil(cssHeight * scale);
    const boxStyle =
      `width:${A4_PDF_WIDTH_PX}px;padding:${A4_PDF_MARGIN_PX}px;margin:0;box-sizing:border-box;` +
      "background:#fff;color:#111;font-family:'Times New Roman',serif;font-size:11pt;line-height:1.45;";
    const html = new XMLSerializer().serializeToString(flat);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" width="' + width + '" height="' + outputHeight + '">' +
      '<foreignObject width="100%" height="100%">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" style="' + boxStyle + "transform:scale(" + scale + ');transform-origin:top left;">' +
      html +
      "</div></foreignObject></svg>";
    const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    const image = new Image();
    image.src = svgUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("تعذر تجهيز معاينة المستند. جرّب الطباعة أو تحديث الصفحة."));
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not supported in this browser");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, outputHeight);
    context.drawImage(image, 0, 0, width, outputHeight);
    return canvas;
  } finally {
    container.remove();
  }
}

/** Export a document view as a paged A4 PDF. */
export async function shareElementAsA4Pdf(element: HTMLElement, filename: string): Promise<PdfShareResult> {
  const fullCanvas = await renderA4Canvas(element);
  const width = fullCanvas.width;
  const pagePixelHeight = Math.floor((width * 841.89) / 595.28);
  const pageImages: { jpeg: Uint8Array; height: number }[] = [];
  for (let top = 0; top < fullCanvas.height; top += pagePixelHeight) {
    const sliceHeight = Math.min(pagePixelHeight, fullCanvas.height - top);
    const page = document.createElement("canvas");
    page.width = width;
    page.height = sliceHeight;
    const context = page.getContext("2d");
    if (!context) throw new Error("Canvas is not supported in this browser");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, sliceHeight);
    context.drawImage(fullCanvas, 0, top, width, sliceHeight, 0, 0, width, sliceHeight);
    pageImages.push({ jpeg: await canvasJpeg(page), height: sliceHeight });
  }
  const pdf = makePdf(pageImages.map((page) => page.jpeg), width, pageImages.map((page) => page.height));
  return sharePdfFile(pdf, filename);
}

/** Share the same A4 document as a single PNG image. */
export async function shareElementAsA4Image(element: HTMLElement, filename: string): Promise<PdfShareResult> {
  const canvas = await renderA4Canvas(element);
  return shareImageFile(await canvasPng(canvas), filename);
}

// Geometry properties are resolved to px against the on-screen modal (often a
// narrow mobile card). Copying them into a standalone A4 print window freezes
// every child at the modal's width and squeezes/clips the printed document.
// Skip them for print so the print stylesheet controls the A4 layout; the
// raster PDF path still copies them so the captured canvas matches the modal.
function isPrintLayoutGeometry(property: string) {
  return /^(width|height|min-width|max-width|min-height|max-height|inline-size|block-size|min-inline-size|max-inline-size|min-block-size|max-block-size|inset|inset-.+|top|right|bottom|left|position|transform|translate|scale|rotate|flex|flex-basis|flex-grow|flex-shrink|grid-template-columns|grid-template-rows|grid-auto-columns|grid-auto-rows)$/.test(property);
}

function copyComputedStyles(source: Element, target: Element, forPrint = false) {
  const computed = getComputedStyle(source);
  const style = (target as HTMLElement).style;
  for (let i = 0; i < computed.length; i++) {
    const property = computed.item(i);
    if (forPrint && isPrintLayoutGeometry(property)) continue;
    style.setProperty(property, computed.getPropertyValue(property), computed.getPropertyPriority(property));
  }
  const sourceChildren = Array.from(source.children);
  const targetChildren = Array.from(target.children);
  sourceChildren.forEach((child, index) => {
    const targetChild = targetChildren[index];
    if (targetChild) copyComputedStyles(child, targetChild, forPrint);
  });
}

async function inlineImageSources(root: HTMLElement) {
  // CSS URLs embedded in the cloned document can taint the PDF canvas even
  // when ordinary <img> elements are converted to data URLs below.
  const styled = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  for (const element of styled) {
    const style = element.style as CSSStyleDeclaration & { webkitMaskImage?: string };
    for (let index = style.length - 1; index >= 0; index--) {
      const property = style.item(index);
      const value = style.getPropertyValue(property);
      const urls = value.match(/url\((?:'([^']*)'|"([^"]*)"|([^)]*))\)/gi) || [];
      if (urls.some(url => !/url\(\s*(['"]?)data:/i.test(url))) style.setProperty(property, "none");
    }
  }
  root.querySelectorAll("svg image").forEach(node => {
    const href = node.getAttribute("href") || node.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "";
    if (href && !href.startsWith("data:")) node.remove();
  });
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(images.map(async image => {
    try {
      const response = await fetch(image.currentSrc || image.src, { mode: "cors" });
      if (!response.ok) throw new Error("Image unavailable");
      const blob = await response.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Image conversion failed"));
        reader.onerror = () => reject(reader.error || new Error("Image conversion failed"));
        reader.readAsDataURL(blob);
      });
      image.src = dataUrl;
    } catch {
      image.remove();
    }
  }));
}

/** Open a standalone, text-selectable A4 print document for a document view. */
export async function printElementAsA4(element: HTMLElement, title: string): Promise<boolean> {
  return printElementAsA4Internal(element, title, true);
}

/** Inline-styled documents (invoice/statement) keep their percentage widths
 *  instead of copying computed px widths that would clip columns on A4. */
export async function printInlineElementAsA4(element: HTMLElement, title: string): Promise<boolean> {
  return printElementAsA4Internal(element, title, false);
}

async function printElementAsA4Internal(element: HTMLElement, title: string, copyStyles: boolean): Promise<boolean> {
  // Open synchronously during the user's click gesture to avoid popup blockers.
  const printWindow = window.open("", "_blank");
  if (!printWindow) return false;
  const safeTitle = title.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const direction = element.dir || document.documentElement.dir || "rtl";
  const printOrigin = location.origin || "";
  // Print layout contract: fit the A4 printable width without squeezing numeric
  // columns (numbers stay on one line), keep official headers/colors, and put
  // clean document clones at the page width instead of modal widths. The exact
  // same stylesheet (A4_PRINT_CSS) is reused by the PDF export so a shared PDF
  // is pixel-for-pixel the printed document.
  const styles = A4_PRINT_CSS;
  // Never leave the tab blank while fonts/images are being prepared.
  printWindow.document.open();
  printWindow.document.write('<!doctype html><html dir="' + direction + '"><head><meta charset="utf-8"><title>' + safeTitle + '</title></head><body style="font-family:serif;padding:24px">Preparing document…</body></html>');
  printWindow.document.close();

  let printed = false;
  const doPrint = () => { if (printed) return; printed = true; try { printWindow.focus(); printWindow.print(); } catch { /* leave the document open for manual print */ } };
  // Wait for the standalone window to finish loading (including data-URL
  // images) before opening the print dialog; otherwise Chrome can print a
  // half-painted page. The timeout guarantees the dialog still appears when
  // the popup's load event is not delivered for document.write output.
  const waitForPopupReady = () => new Promise<void>(resolve => {
    let remaining = 0;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.setTimeout(doPrint, 40);
      resolve();
    };
    try {
      const images = Array.from(printWindow.document.images || []);
      const pending = images.filter(image => !image.complete);
      if (!pending.length) { done(); return; }
      remaining = pending.length;
      const oneDone = () => { remaining -= 1; if (remaining <= 0) done(); };
      pending.forEach(image => {
        image.addEventListener("load", oneDone, { once: true });
        image.addEventListener("error", oneDone, { once: true });
      });
      window.setTimeout(done, 1200);
    } catch {
      done();
    }
  });
  const schedulePrint = () => { void waitForPopupReady(); };
  try {
    const fontsReady = typeof document.fonts?.ready?.then === "function" ? document.fonts.ready : Promise.resolve();
    await Promise.race([fontsReady, new Promise(resolve => window.setTimeout(resolve, 1500))]);
    const clone = element.cloneNode(true) as HTMLElement;
    if (copyStyles) { try { copyComputedStyles(element, clone, true); } catch { /* keep the element's own inline styles */ } }
    clone.querySelectorAll(".invoice-print-actions, button").forEach(node => node.remove());
    clone.classList.add("erp-print-document");
    clone.querySelectorAll(".document-detail-lines, .table-wrap").forEach(node => {
      const block = node as HTMLElement;
      block.style.maxHeight = "none"; block.style.height = "auto"; block.style.overflow = "visible";
    });
    // Inline images (company logo, product thumbnails) as data URLs so the
    // about:blank print window never loses relative image paths.
    await inlineImageSources(clone);
    Object.assign(clone.style, { position:"static", inset:"auto", width:"100%", minWidth:"0", maxWidth:"none", maxHeight:"none", height:"auto", overflow:"visible", transform:"none", margin:"0", borderRadius:"0", boxShadow:"none", background:"#fff", color:"#111", boxSizing:"border-box" });
    printWindow.document.open();
    printWindow.document.write('<!doctype html><html lang="' + (direction === "rtl" ? "ar" : "en") + '" dir="' + direction + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base href="' + printOrigin + '/"><title>' + safeTitle + '</title><style>' + styles + '</style></head><body>' + clone.outerHTML + '</body></html>');
    printWindow.onload = schedulePrint;
    printWindow.document.close();
  } catch {
    // If style copying fails, still print the document markup instead of a blank tab.
    try {
      printWindow.document.open();
      printWindow.document.write('<!doctype html><html dir="' + direction + '"><head><meta charset="utf-8"><base href="' + printOrigin + '/"><title>' + safeTitle + '</title><style>' + styles + '</style></head><body>' + element.outerHTML + '</body></html>');
      printWindow.document.close();
    } catch {
      printWindow.close();
      return false;
    }
  }
  printWindow.onload = schedulePrint;
  // Fallback for browsers that do not fire load for document.write output.
  window.setTimeout(schedulePrint, 500);
  return true;
}

function concatBytes(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

async function canvasJpeg(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not encode PDF page")), "image/jpeg", 0.94));
  return new Uint8Array(await blob.arrayBuffer());
}

function makePdf(pageImages: Uint8Array[], imageWidth: number, pagePixelHeights: number[]) {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [0];
  let length = 0;
  const pushText = (value: string) => {
    const bytes = encoder.encode(value);
    parts.push(bytes);
    length += bytes.length;
  };
  const pushBytes = (value: Uint8Array) => {
    parts.push(value);
    length += value.length;
  };
  const pageCount = pageImages.length;
  const objectCount = 2 + pageCount * 3;
  pushText("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const object = (id: number, body: () => void) => {
    offsets[id] = length;
    pushText(id + " 0 obj\n");
    body();
    pushText("\nendobj\n");
  };
  object(1, () => pushText("<< /Type /Catalog /Pages 2 0 R >>"));
  object(2, () => pushText("<< /Type /Pages /Count " + pageCount + " /Kids [" + pageImages.map((_, i) => (3 + i * 3) + " 0 R").join(" ") + "] >>"));
  pageImages.forEach((jpeg, index) => {
    const pageId = 3 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    // Fit the page height to the rendered slice (still A4 width) so a short
    // document is not shrunk into the top of a mostly blank A4 page. Full
    // slices keep the exact A4 height (imageWidth x 841.89/595.28 points).
    const imageHeight = pagePixelHeights[index] || 0;
    const pageHeightPt = imageWidth > 0 ? Math.max(1, 595.28 * imageHeight / imageWidth) : 841.89;
    object(pageId, () => pushText("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 " + pageHeightPt.toFixed(2) + "] /Resources << /XObject << /Im0 " + imageId + " 0 R >> >> /Contents " + contentId + " 0 R >>"));
    const stream = "q\n595.28 0 0 " + pageHeightPt.toFixed(2) + " 0 0 cm\n/Im0 Do\nQ";
    object(contentId, () => pushText("<< /Length " + encoder.encode(stream).length + " >>\nstream\n" + stream + "\nendstream"));
    object(imageId, () => {
      pushText("<< /Type /XObject /Subtype /Image /Width " + imageWidth + " /Height " + imageHeight + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpeg.length + " >>\nstream\n");
      pushBytes(jpeg);
      pushText("\nendstream");
    });
  });
  const xrefOffset = length;
  pushText("xref\n0 " + (objectCount + 1) + "\n0000000000 65535 f \n");
  for (let id = 1; id <= objectCount; id++) pushText(String(offsets[id]).padStart(10, "0") + " 00000 n \n");
  pushText("trailer\n<< /Size " + (objectCount + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF");
  return new Blob([concatBytes(parts)], { type: "application/pdf" });
}

async function renderElementCanvas(element: HTMLElement): Promise<HTMLCanvasElement> {
  await document.fonts.ready;
  const clone = element.cloneNode(true) as HTMLElement;
  copyComputedStyles(element, clone);
  clone.querySelectorAll(".invoice-print-actions, button").forEach(node => node.remove());
  clone.querySelectorAll(".document-detail-lines").forEach(node => {
    const block = node as HTMLElement;
    block.style.maxHeight = "none";
    block.style.height = "auto";
    block.style.overflow = "visible";
  });
  Object.assign(clone.style, {
    position: "static", inset: "auto", width: element.getBoundingClientRect().width + "px",
    maxWidth: "none", maxHeight: "none", height: "auto", overflow: "visible",
    transform: "none", margin: "0", borderRadius: "0", boxShadow: "none",
    background: "#ffffff", color: "#111111"
  });
  await inlineImageSources(clone);
  const rectWidth = Math.max(1, element.getBoundingClientRect().width);
  const width = Math.max(600, Math.ceil(rectWidth * 2));
  // The raster canvas is `scale`x the element; the serialized clone must be
  // scaled by the same factor inside the SVG viewport, otherwise the
  // document renders in the top-left quarter with white space everywhere.
  const scale = width / rectWidth;
  const outputHeight = Math.max(1, Math.ceil(element.scrollHeight * scale));
  const html = new XMLSerializer().serializeToString(clone);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" width="' + width + '" height="' + outputHeight + '"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:' + rectWidth + 'px;height:' + element.scrollHeight + 'px;transform:scale(' + scale + ');transform-origin:top left;background:#fff;color:#111;font-family:Times New Roman,serif;">' + html + '</div></foreignObject></svg>';
  // NOTE: SVG <foreignObject> loaded from a blob: URL taints the canvas in
  // Chromium (toBlob throws "Tainted canvases may not be exported"), while the
  // same SVG as a data: URL stays origin-clean. Always rasterize from data:.
  const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  const image = new Image();
  image.src = svgUrl;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("تعذر تجهيز معاينة المستند. جرّب الطباعة أو تحديث الصفحة."));
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = outputHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not supported in this browser");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, outputHeight);
  context.drawImage(image, 0, 0, width, outputHeight);
  return canvas;
}

export async function shareElementAsPdf(element: HTMLElement, filename: string): Promise<PdfShareResult> {
  try {
    const fullCanvas = await renderElementCanvas(element);
    const width = fullCanvas.width;
    const pagePixelHeight = Math.floor(width * 841.89 / 595.28);
    const pageImages: { jpeg: Uint8Array; height: number }[] = [];
    for (let top = 0; top < fullCanvas.height; top += pagePixelHeight) {
      const sliceHeight = Math.min(pagePixelHeight, fullCanvas.height - top);
      const page = document.createElement("canvas");
      page.width = width;
      page.height = sliceHeight;
      const context = page.getContext("2d");
      if (!context) throw new Error("Canvas is not supported in this browser");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, sliceHeight);
      context.drawImage(fullCanvas, 0, top, width, sliceHeight, 0, 0, width, sliceHeight);
      pageImages.push({ jpeg: await canvasJpeg(page), height: sliceHeight });
    }
    const pagePdf = makePdf(pageImages.map(p => p.jpeg), width, pageImages.map(p => p.height));
    return sharePdfFile(pagePdf, filename);
  } catch (error) {
    // Last resort: if rasterization is blocked (tainted canvas / image load),
    // open the standalone A4 print document so the user can save it as PDF.
    try {
      if (await printElementAsA4(element, filename)) return "downloaded";
    } catch { /* fall through to the original error */ }
    throw error;
  }
}

export async function shareElementAsImage(element: HTMLElement, filename: string): Promise<PdfShareResult> {
  try {
    return shareImageFile(await canvasPng(await renderElementCanvas(element)), filename);
  } catch (error) {
    try {
      if (await printElementAsA4(element, filename)) return "downloaded";
    } catch { /* fall through to the original error */ }
    throw error;
  }
}

export async function shareSummaryAsPdf(filename:string,title:string,fields:Array<[string,string]>,info?:DocumentShareInfo,format:ShareDocumentFormat="pdf"):Promise<PdfShareResult>{
 const root=document.createElement("div");
 root.dir="rtl";
 Object.assign(root.style,{position:"fixed",inset:"0 auto auto -10000px",width:"760px",padding:"36px",background:"#fff",color:"#111",fontFamily:"Times New Roman,serif",fontSize:"16px",lineHeight:"1.7",boxSizing:"border-box"});
 const heading=document.createElement("h1");heading.textContent=title;Object.assign(heading.style,{fontSize:"26px",margin:"0 0 24px",borderBottom:"2px solid #222",paddingBottom:"12px"});root.appendChild(heading);
 const table=document.createElement("table");Object.assign(table.style,{width:"100%",borderCollapse:"collapse"});
 for(const [label,value] of fields){const tr=document.createElement("tr");for(const text of [label,value]){const td=document.createElement("td");td.textContent=text;Object.assign(td.style,{border:"1px solid #cbd5e1",padding:"10px",verticalAlign:"top"});tr.appendChild(td);}table.appendChild(tr);}
 root.appendChild(table);document.body.appendChild(root);
 try{
  const shareName=buildDocumentShareFilename(info?.partyName,info?.dateLabel,info?.fallbackTitle||filename||title);
  return format==="image" ? await shareElementAsImage(root,shareName) : await shareElementAsPdf(root,shareName);
 }finally{root.remove();}
}

/** Share an existing document view as PDF or PNG.
 *  Renders the document in its printed A4 form (not a screenshot of the on-screen
 *  modal) so both formats match what printing produces. */
export async function shareDocumentFile(element:HTMLElement,input:DocumentShareInfo,format:ShareDocumentFormat="pdf"):Promise<PdfShareResult>{
 const filename=buildDocumentShareFilename(input.partyName,input.dateLabel,input.fallbackTitle);
 return format==="image" ? shareElementAsA4Image(element,filename) : shareElementAsA4Pdf(element,filename);
}

/** Backward-compatible PDF-only wrapper. */
export async function shareDocumentPdf(element:HTMLElement,input:DocumentShareInfo):Promise<PdfShareResult>{
 return shareDocumentFile(element,input,"pdf");
}
