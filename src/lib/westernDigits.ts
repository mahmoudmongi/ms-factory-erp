const westernize = (value: string) => value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) =>
  String(digit.charCodeAt(0) >= 0x06f0 ? digit.charCodeAt(0) - 0x06f0 : digit.charCodeAt(0) - 0x0660),
);

function normalizeText(root: ParentNode) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest("script,style,noscript")) continue;
    const current = node.nodeValue ?? "";
    const normalized = westernize(current);
    if (normalized !== current) node.nodeValue = normalized;
  }
}

function normalizeNumericControls(root: ParentNode) {
  const selector = 'input[type="number"],input[type="date"],input[type="datetime-local"],input[type="time"]';
  if (root instanceof HTMLInputElement && root.matches(selector)) root.lang = "en";
  root.querySelectorAll<HTMLInputElement>(selector).forEach((input) => {
    input.lang = "en";
  });
}

/** Keep all displayed numerals Western while preserving Arabic UI direction and copy. */
export function installWesternDigits(root: HTMLElement) {
  const normalizeElement = (element: Element) => {
    for (const attribute of ["placeholder", "title", "aria-label", "value"]) {
      const value = element.getAttribute(attribute);
      if (value !== null) {
        const normalized = westernize(value);
        if (normalized !== value) element.setAttribute(attribute, normalized);
      }
    }
  };

  normalizeText(root);
  normalizeNumericControls(root);
  root.querySelectorAll("*").forEach(normalizeElement);

  const onInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    if (target instanceof HTMLInputElement && ["password", "email"].includes(target.type)) return;
    const normalized = westernize(target.value);
    if (normalized !== target.value) {
      const setter = Object.getOwnPropertyDescriptor(
        target instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(target, normalized);
    }
  };

  root.addEventListener("input", onInput, true);
  root.addEventListener("change", onInput, true);

  let pendingAdded = new Set<Node>();
  let pendingAttributes = new Set<Element>();
  let frame = 0;
  const flush = () => {
    frame = 0;
    pendingAttributes.forEach(normalizeElement);
    pendingAttributes.clear();
    const nodes = [...pendingAdded];
    pendingAdded.clear();
    for (const node of nodes) {
      if (!node.isConnected) continue;
      if (node.nodeType === Node.TEXT_NODE) {
        const current = node.nodeValue ?? "";
        const normalized = westernize(current);
        if (normalized !== current) node.nodeValue = normalized;
      } else if (node instanceof Element) {
        normalizeText(node);
        normalizeNumericControls(node);
        normalizeElement(node);
        node.querySelectorAll("*").forEach(normalizeElement);
      }
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "characterData" && record.target.nodeType === Node.TEXT_NODE) {
        const current = record.target.nodeValue ?? "";
        const normalized = westernize(current);
        if (normalized !== current) record.target.nodeValue = normalized;
        continue;
      }
      if (record.type === "attributes" && record.target instanceof Element) {
        pendingAttributes.add(record.target);
        continue;
      }
      record.addedNodes.forEach((node) => pendingAdded.add(node));
    }
    if (!frame && (pendingAdded.size || pendingAttributes.size)) frame = requestAnimationFrame(flush);
  });

  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["placeholder", "title", "aria-label", "value"],
  });

  return () => {
    observer.disconnect();
    root.removeEventListener("input", onInput, true);
    root.removeEventListener("change", onInput, true);
  };
}
