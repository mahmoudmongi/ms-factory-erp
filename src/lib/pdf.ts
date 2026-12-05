type PdfShareResult = "shared" | "downloaded" | "cancelled";

function copyComputedStyles(source: Element, target: Element) {
  const computed = getComputedStyle(source);
  const style = (target as HTMLElement).style;
  for (let i = 0; i < computed.length; i++) {
    const property = computed.item(i);
    style.setProperty(property, computed.getPropertyValue(property), computed.getPropertyPriority(property));
  }
  const sourceChildren = Array.from(source.children);
  const targetChildren = Array.from(target.children);
  sourceChildren.forEach((child, index) => {
    const targetChild = targetChildren[index];
    if (targetChild) copyComputedStyles(child, targetChild);
  });
}

async function inlineImageSources(root: HTMLElement) {
  // Remove remote CSS image resources from the export clone. SVG foreignObject
  // keeps those URLs alive and can taint the canvas during PDF generation.
  const styled = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  for (const element of styled) {
    const background = element.style.backgroundImage;
    if (background && background.includes("url(") && !background.includes("url(data:")) element.style.backgroundImage = "none";
    const listImage = element.style.listStyleImage;
    if (listImage && listImage.includes("url(") && !listImage.includes("url(data:")) element.style.listStyleImage = "none";
    const style = element.style as CSSStyleDeclaration & { webkitMaskImage?: string };
    const mask = style.maskImage || style.webkitMaskImage;
    if (mask && mask.includes("url(") && !mask.includes("url(data:")) { style.maskImage = "none"; style.webkitMaskImage = "none"; }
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

function makePdf(pageImages: Uint8Array[], imageWidth: number, imageHeight: number) {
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
    object(pageId, () => pushText("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 " + imageId + " 0 R >> >> /Contents " + contentId + " 0 R >>"));
    const stream = "q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ";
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

export async function shareElementAsPdf(element: HTMLElement, filename: string): Promise<PdfShareResult> {
  await document.fonts.ready;
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".invoice-print-actions").forEach(node => node.remove());
  copyComputedStyles(element, clone);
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
  const width = Math.max(600, Math.ceil(element.getBoundingClientRect().width * 2));
  const outputHeight = Math.max(1, Math.ceil(element.scrollHeight * width / element.getBoundingClientRect().width));
  const html = new XMLSerializer().serializeToString(clone);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" width="' + width + '" height="' + outputHeight + '"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:' + element.getBoundingClientRect().width + 'px;height:' + element.scrollHeight + 'px;background:#fff;color:#111;font-family:Times New Roman,serif;">' + html + '</div></foreignObject></svg>';
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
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
    const pageImages: Uint8Array[] = [];
    for (let top = 0; top < fullHeight; top += pagePixelHeight) {
      const page = document.createElement("canvas");
      page.width = width;
      page.height = pagePixelHeight;
      const context = page.getContext("2d");
      if (!context) throw new Error("Canvas is not supported in this browser");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, pagePixelHeight);
      context.drawImage(fullCanvas, 0, top, width, Math.min(pagePixelHeight, fullHeight - top), 0, 0, width, Math.min(pagePixelHeight, fullHeight - top));
      pageImages.push(await canvasJpeg(page));
    }
    const pagePdf = makePdf(pageImages, width, pagePixelHeight);
    const safeName = filename.toLowerCase().endsWith(".pdf") ? filename : filename + ".pdf";
    const file = new File([pagePdf], safeName, { type: "application/pdf" });
    const shareNavigator = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean; share?: (data: ShareData) => Promise<void> };
    if (shareNavigator.share && shareNavigator.canShare?.({ files: [file] })) {
      try {
        await shareNavigator.share({ files: [file], title: safeName.replace(/\.pdf$/i, "") });
        return "shared";
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
        throw error;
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
    return "downloaded";
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
