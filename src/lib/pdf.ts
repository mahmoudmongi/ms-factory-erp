export type PdfShareResult = "shared" | "downloaded" | "cancelled" | "printed";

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
  // clean document clones at the page width instead of modal widths.
  const styles =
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
    // Modal documents (returns, treasury vouchers, ...): show the logo header,
    // hide interactive panels, and let sections flow at the printable width.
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

export async function shareElementAsPdf(element: HTMLElement, filename: string, shareText = "", options?: { whatsappPhone?: string }): Promise<PdfShareResult> {
  const wantsWhatsApp = options?.whatsappPhone !== undefined;
  const whatsappDigits = (options?.whatsappPhone || "").replace(/[^\d]/g, "");
  const whatsappUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(shareText)}`;
  // WhatsApp needs an actual file: open the chat synchronously (popup-safe)
  // on browsers that cannot share files, then download the PDF for attaching.
  let whatsappWindow: Window | null = null;
  if (wantsWhatsApp) {
    const probe = new File([new Uint8Array([0])], "probe.pdf", { type: "application/pdf" });
    const canShareFiles = typeof navigator.canShare === "function" && navigator.canShare({ files: [probe] });
    if (!canShareFiles) whatsappWindow = window.open(whatsappUrl, "_blank");
  }
  // Browsers without the Web Share API (desktop Chrome/Firefox in this
  // environment) cannot receive a shared file, and a downloaded raster PDF
  // is just a picture of the document. Open the real A4 document instead so
  // the user saves a true text PDF from the print dialog.
  const earlyShare = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
  if (!wantsWhatsApp && !earlyShare.share) {
    try {
      if (await printElementAsA4(element, filename)) return "printed";
    } catch { /* fall through to raster + download */ }
  }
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
  try {
    const image = new Image();
    image.src = svgUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("تعذر تجهيز معاينة PDF. جرّب الطباعة أو تحديث الصفحة."));
    });
    const fullHeight = outputHeight;
    const fullCanvas = document.createElement("canvas");
    fullCanvas.width = width;
    fullCanvas.height = fullHeight;
    const fullContext = fullCanvas.getContext("2d");
    if (!fullContext) throw new Error("Canvas is not supported in this browser");
    fullContext.fillStyle = "#ffffff";
    fullContext.fillRect(0, 0, width, fullHeight);
    fullContext.drawImage(image, 0, 0, width, fullHeight);
    const pagePixelHeight = Math.floor(width * 841.89 / 595.28);
    const pageImages: { jpeg: Uint8Array; height: number }[] = [];
    for (let top = 0; top < fullHeight; top += pagePixelHeight) {
      const sliceHeight = Math.min(pagePixelHeight, fullHeight - top);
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
    const safeName = filename.toLowerCase().endsWith(".pdf") ? filename : filename + ".pdf";
    const file = new File([pagePdf], safeName, { type: "application/pdf" });
    const shareNavigator = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean; share?: (data: ShareData) => Promise<void> };
    // Open the native share sheet whenever the browser offers it: the mobile
    // sheet receives the PDF file itself; desktop browsers that cannot share
    // files still open their share picker with the document title/message
    // instead of silently downloading. Download is only the last fallback
    // for browsers with no Web Share support at all.
    if (shareNavigator.share) {
      const title = safeName.replace(/\.pdf$/i, "");
      const canShareFile = shareNavigator.canShare?.({ files: [file] }) === true;
      if (canShareFile) {
        try {
          await shareNavigator.share({ files: [file], title, ...(shareText ? { text: shareText } : {}) });
          return "shared";
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
          // fall through to the text share picker below
        }
      }
      if (!wantsWhatsApp) {
        try {
          await shareNavigator.share({ title, ...(shareText ? { text: shareText } : {}) });
          return "shared";
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
          // fall through to download
        }
      }
    }
    const url = URL.createObjectURL(pagePdf);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = safeName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (wantsWhatsApp && !whatsappWindow) whatsappWindow = window.open(whatsappUrl, "_blank");
    return "downloaded";
  } catch (error) {
    // Last resort: if rasterization is blocked (tainted canvas / image load),
    // open the standalone A4 print document so the user can save it as PDF.
    try {
      if (await printElementAsA4(element, filename)) return "downloaded";
    } catch { /* fall through to the original error */ }
    throw error;
  }
}

export async function shareSummaryAsPdf(filename:string,title:string,fields:Array<[string,string]>,shareText="",formInput?:{ar:boolean;partyName?:string;dateLabel?:string;phone?:string;message?:string;fallbackTitle?:string}):Promise<PdfShareResult>{
 const root=document.createElement("div");
 root.dir="rtl";
 Object.assign(root.style,{position:"fixed",inset:"0 auto auto -10000px",width:"760px",padding:"36px",background:"#fff",color:"#111",fontFamily:"Times New Roman,serif",fontSize:"16px",lineHeight:"1.7",boxSizing:"border-box"});
 const heading=document.createElement("h1");heading.textContent=title;Object.assign(heading.style,{fontSize:"26px",margin:"0 0 24px",borderBottom:"2px solid #222",paddingBottom:"12px"});root.appendChild(heading);
 const table=document.createElement("table");Object.assign(table.style,{width:"100%",borderCollapse:"collapse"});
 for(const [label,value] of fields){const tr=document.createElement("tr");for(const text of [label,value]){const td=document.createElement("td");td.textContent=text;Object.assign(td.style,{border:"1px solid #cbd5e1",padding:"10px",verticalAlign:"top"});tr.appendChild(td);}table.appendChild(tr);}
 root.appendChild(table);document.body.appendChild(root);
 try{
  if(formInput){
   const {openDocumentShareForm}=await import("./shareForm");
   const form=await openDocumentShareForm({...formInput,message:formInput.message||shareText});
   if(!form)return "cancelled";
   return form.channel==="whatsapp"
    ?shareElementAsPdf(root,form.title,form.message,{whatsappPhone:form.phone})
    :shareElementAsPdf(root,form.title,form.message);
  }
  return await shareElementAsPdf(root,filename,shareText);
 }finally{root.remove();}
}
