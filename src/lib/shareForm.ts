import { shareElementAsPdf, type PdfShareResult } from "./pdf";

export type DocumentShareFormInput = {
  ar: boolean;
  partyName?: string | null;
  dateLabel?: string | null;
  phone?: string | null;
  message?: string;
  fallbackTitle?: string;
};

export type DocumentShareFormResult = {
  channel: "whatsapp" | "share";
  title: string;
  phone: string;
  message: string;
};

function field(labelText: string, control: HTMLElement) {
  const label = document.createElement("label");
  Object.assign(label.style, { display: "grid", gap: "4px", fontWeight: "600", fontSize: "13px" });
  label.textContent = labelText;
  label.appendChild(control);
  return label;
}

/** Ask for the document title, WhatsApp number and message before sending.
 *  The title defaults to "party name - date" so every sent copy is identifiable. */
export function openDocumentShareForm(input: DocumentShareFormInput): Promise<DocumentShareFormResult | null> {
  return new Promise(resolve => {
    const ar = input.ar;
    const defaultTitle = [input.partyName, input.dateLabel].filter(Boolean).join(" - ")
      || input.fallbackTitle || (ar ? "مستند" : "Document");
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop document-share-backdrop";
    overlay.setAttribute("role", "presentation");
    const modal = document.createElement("div");
    modal.className = "catalog-modal document-share-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.dir = ar ? "rtl" : "ltr";
    Object.assign(modal.style, { width: "min(520px,94vw)", maxWidth: "94vw", padding: "20px 22px", display: "flex", flexDirection: "column", gap: "12px" });

    const heading = document.createElement("h2");
    heading.textContent = ar ? "إرسال المستند" : "Send document";
    Object.assign(heading.style, { margin: "0", fontSize: "20px" });

    const form = document.createElement("div");
    form.className = "catalog-form";
    Object.assign(form.style, { display: "grid", gap: "10px" });

    const titleInput = document.createElement("input");
    titleInput.value = defaultTitle;
    const phoneInput = document.createElement("input");
    phoneInput.type = "tel";
    phoneInput.inputMode = "tel";
    phoneInput.value = input.phone || "";
    phoneInput.placeholder = "+20 1xx xxx xxxx";
    const messageInput = document.createElement("textarea");
    messageInput.rows = 3;
    messageInput.value = input.message || (ar ? `مرفق مستند ${defaultTitle}` : `Attached document ${defaultTitle}`);

    form.append(
      field(ar ? "عنوان المستند" : "Document title", titleInput),
      field(ar ? "رقم واتساب" : "WhatsApp number", phoneInput),
      field(ar ? "نص الرسالة" : "Message", messageInput),
    );

    const hint = document.createElement("p");
    hint.textContent = ar
      ? "سيتم تجهيز ملف PDF وإرفاقه في محادثة واتساب."
      : "The PDF will be prepared and attached to the WhatsApp chat.";
    Object.assign(hint.style, { margin: "0", fontSize: "12px", opacity: "0.7" });

    const actions = document.createElement("div");
    actions.className = "catalog-actions";
    Object.assign(actions.style, { display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" });
    const whatsappButton = document.createElement("button");
    whatsappButton.type = "button";
    whatsappButton.className = "catalog-button primary";
    whatsappButton.textContent = ar ? "إرسال واتساب" : "Send via WhatsApp";
    const shareButton = document.createElement("button");
    shareButton.type = "button";
    shareButton.className = "catalog-button";
    shareButton.textContent = ar ? "مشاركة PDF" : "Share PDF";
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "catalog-button";
    closeButton.textContent = ar ? "إغلاق" : "Close";
    actions.append(whatsappButton, shareButton, closeButton);

    modal.append(heading, form, hint, actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    let settled = false;
    let interactive = false;
    const finish = (result: DocumentShareFormResult | null) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      document.body.style.overflow = previousOverflow;
      resolve(result);
    };
    const submit = (channel: DocumentShareFormResult["channel"]) => {
      if (!interactive) return;
      const title = titleInput.value.trim();
      if (!title) {
        titleInput.setCustomValidity(ar ? "اكتب عنوان المستند" : "Enter a document title");
        titleInput.reportValidity();
        titleInput.focus();
        return;
      }
      finish({ channel, title, phone: phoneInput.value.trim(), message: messageInput.value.trim() || title });
    };
    const onKey = (event: KeyboardEvent) => {
      if (!interactive) return;
      if (event.key === "Escape") { event.preventDefault(); finish(null); }
    };
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("mousedown", event => { if (interactive && event.target === overlay) finish(null); });
    titleInput.addEventListener("input", () => titleInput.setCustomValidity(""));
    whatsappButton.addEventListener("click", () => submit("whatsapp"));
    shareButton.addEventListener("click", () => submit("share"));
    closeButton.addEventListener("click", () => finish(null));
    // The opening click can land on the freshly inserted form; wait one beat
    // before accepting input so a single click cannot submit it instantly.
    window.setTimeout(() => { interactive = true; titleInput.focus(); titleInput.select(); }, 250);
  });
}

/** Open the share form, then send the prepared PDF through WhatsApp or the
 *  native share sheet. Cancelling the form never generates a file. */
export async function shareDocumentPdf(element: HTMLElement, input: DocumentShareFormInput): Promise<PdfShareResult> {
  const form = await openDocumentShareForm(input);
  if (!form) return "cancelled";
  return form.channel === "whatsapp"
    ? shareElementAsPdf(element, form.title, form.message, { whatsappPhone: form.phone })
    : shareElementAsPdf(element, form.title, form.message);
}
