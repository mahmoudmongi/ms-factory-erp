import { buildDocumentShareFilename, printInlineElementAsA4, shareElementAsImage, shareElementAsPdf, type ShareDocumentFormat } from "./pdf";
import { currencyLabel } from "./format";
import { partyDisplayBalance } from "./money";

/**
 * Clean, Manager-style A4 invoice document built from real invoice data.
 * The element carries fully inline styles so it renders identically when
 * printed (text-selectable) and when rasterized for the native share sheet
 * on mobile. This replaces screenshots of the app modal.
 */

export type InvoiceDocumentLine = {
  name: string;
  variant?: string;
  /** Optional product image URL shown beside the item name. */
  imageUrl?: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  discount: number;
  total: number;
};

export type InvoiceDocumentPayment = {
  number: string;
  dateLabel: string;
  amount: number;
  statusLabel?: string;
};

/** One signed non-invoice-line amount from an imported companion journal
 *  (shipping, bank charges, subcontracting, sundries, purchase discounts…),
 *  labelled by its chart-of-accounts name. */
export type InvoiceDocumentAdditionalCost = {
  label: string;
  amount: number;
};

export type InvoiceDocumentData = {
  kind: "sales" | "purchase";
  language: "ar" | "en";
  companyName: string;
  companyAddress?: string | null;
  companyTaxNumber?: string | null;
  logoUrl?: string;
  partyName: string;
  partyPhone?: string | null;
  partyTaxNumber?: string | null;
  partyAddress?: string | null;
  documentNumber: string;
  /** Override the default "Invoice No." label for returns/vouchers. */
  documentNumberLabel?: string;
  /** Override the default "Sales/Purchase Invoice" title. */
  documentTitle?: string;
  documentDateLabel: string;
  dueDateLabel?: string;
  statusLabel?: string;
  warehouseName?: string;
  currency: string;
  lines: InvoiceDocumentLine[];
  paid?: number;
  outstanding?: number;
  /** Portion of `paid` settled by manual journals (not cash vouchers). */
  journalSettled?: number;
  /** Whole-invoice (header) discount in document currency, if any. */
  headerDiscount?: number;
  /** Tax amount stored on the posted document (0 while tax is dormant). */
  taxAmount?: number;
  /** Authoritative document total when the caller already has it. */
  totalOverride?: number;
  /** Companion-journal additional costs/discounts in document currency. */
  additionalCosts?: InvoiceDocumentAdditionalCost[];
  /** Actual settlement vouchers allocated to this invoice (posted only). */
  payments?: InvoiceDocumentPayment[];
  notes?: string;
  /** Extra labelled fields (voucher account, method, reference…). */
  metaFields?: Array<[string, string]>;
};

const BORDER = "#d7e2ee";
const ZEBRA = "#f3f7fb";
const MUTED = "#63748a";
const NEGATIVE = "#c62828";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  styles: Partial<CSSStyleDeclaration>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node.style, styles);
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Fix table column widths (percent) so the document fits the A4 page. */
function addColumns(table: HTMLTableElement, widths: number[]) {
  const group = document.createElement("colgroup");
  for (const width of widths) {
    const col = document.createElement("col");
    col.style.width = width + "%";
    group.appendChild(col);
  }
  table.appendChild(group);
}

/** Footer for shared/sent copies: company name, address and tax number.
 *  Shared copies carry no signature boxes — the footer replaces them. */
function appendCompanyFooter(root: HTMLElement, name: string, address?: string | null, tax?: string | null, ar: boolean = true) {
  const parts = [name];
  if (address) parts.push(address);
  if (tax) parts.push(`${ar ? "الرقم الضريبي" : "Tax No."}: ${tax}`);
  root.appendChild(el("div", {
    borderTop: `1px solid ${BORDER}`, marginTop: "44px", paddingTop: "10px",
    textAlign: "center", fontSize: "12.5px", color: MUTED,
  }, parts.join("  ·  ")));
}

export function buildInvoiceDocumentElement(data: InvoiceDocumentData, options?: { shared?: boolean }): HTMLElement {
  const ar = data.language === "ar";
  const locale = ar ? "en-US" : "en-US";
  // Isolate negative numbers so the minus stays before the digits in RTL
  // documents (otherwise bidi renders "-1,234.00" as "1,234.00-").
  const isolate = (s: string) => (s.startsWith("-") ? `\u2066${s}\u2069` : s);
  const money = (value: number) =>
    isolate(new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value || 0));
  const qty = (value: number) =>
    isolate(new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value || 0));
  const curr = currencyLabel(data.currency, ar);

  // Official documents keep a restrained formal navy palette in both
  // directions — never the app's colorful section accents.
  const ACCENT = "#2f6fb2";
  const ACCENT_DARK = "#1d4e79";
  const ACCENT_TINT_STRONG = "#d9e4f0";
  const companyName = data.companyName?.trim() ? data.companyName : "MS Factory";

  const subtotal = data.lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);
  const discountTotal = data.lines.reduce((sum, l) => sum + (l.discount || 0), 0);
  const headerDiscount = Math.max(0, Number(data.headerDiscount || 0));
  const additionalCosts = (data.additionalCosts || []).filter(cost => Math.abs(Number(cost.amount || 0)) > 0.005);
  const additionalCostsTotal = additionalCosts.reduce((sum, cost) => sum + Number(cost.amount || 0), 0);
  const taxAmount = Math.max(0, Number(data.taxAmount || 0));
  const computedGrandTotal = data.lines.reduce((sum, l) => sum + l.total, 0) - headerDiscount + additionalCostsTotal + taxAmount;
  const grandTotal = data.totalOverride !== undefined && Number.isFinite(Number(data.totalOverride)) ? Number(data.totalOverride) : computedGrandTotal;

  const root = el("div", {
    width: "794px",
    padding: "20px 40px 32px",
    background: "#ffffff",
    color: "#1f2937",
    fontFamily: "'Times New Roman', Times, serif",
    fontSize: "15px",
    lineHeight: "1.55",
    boxSizing: "border-box",
  });
  root.dir = ar ? "rtl" : "ltr";
  root.lang = data.language;

  // Header: centered company brand (logo above the name), then a
  // distributed row with the document title on one side and meta on the other.
  const header = el("div", { paddingBottom: "12px", borderBottom: `3px solid ${ACCENT}` });
  header.className = "inv-doc-header";
  const brand = el("div", { display: "flex", flexDirection: "column", alignItems: "center", gap: "5px", textAlign: "center" });
  brand.className = "inv-doc-brand";
  // Uploaded company logo first; fall back to the built-in MS Factory emblem
  // so official documents always carry the company mark.
  const img = el("img", { display: "block", height: "56px", width: "220px", maxHeight: "56px", maxWidth: "220px", objectFit: "contain", objectPosition: "center center" });
  img.src = data.logoUrl || `${import.meta.env.BASE_URL}icons/ms-factory.svg`;
  img.alt = companyName;
  brand.appendChild(img);
  brand.appendChild(el("div", { fontSize: "21px", fontWeight: "bold", color: ACCENT_DARK, lineHeight: "1.2" }, companyName));
  const brandSub: string[] = [];
  if (data.companyAddress) brandSub.push(data.companyAddress);
  if (data.companyTaxNumber) brandSub.push(`${ar ? "الرقم الضريبي" : "Tax No."}: ${data.companyTaxNumber}`);
  if (brandSub.length) brand.appendChild(el("div", { fontSize: "12.5px", color: MUTED }, brandSub.join("  ·  ")));
  header.appendChild(brand);

  const metaRow = el("div", { display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "16px", flexWrap: "wrap", marginTop: "12px" });
  metaRow.className = "inv-doc-meta-row";
  metaRow.appendChild(el("div",
    { fontSize: "25px", fontWeight: "bold", color: ACCENT_DARK, lineHeight: "1.15" },
    data.documentTitle || (ar ? (data.kind === "sales" ? "فاتورة مبيعات" : "فاتورة مشتريات") : (data.kind === "sales" ? "Sales Invoice" : "Purchase Invoice"))));
  const metaGroup = el("div", { display: "flex", gap: "24px", flexWrap: "wrap" });
  const metaLines: Array<[string, string]> = [
    [data.documentNumberLabel || (ar ? "رقم الفاتورة" : "Invoice No."), data.documentNumber],
    [ar ? "التاريخ" : "Date", data.documentDateLabel],
  ];
  if (data.dueDateLabel) metaLines.push([ar ? "تاريخ الاستحقاق" : "Due Date", data.dueDateLabel]);
  for (const [label, value] of data.metaFields || []) metaLines.push([label, value]);
  for (const [label, value] of metaLines) {
    const item = el("div", {});
    item.appendChild(el("div", { fontSize: "11.5px", fontWeight: "bold", color: MUTED }, label));
    item.appendChild(el("div", { fontSize: "14px", fontWeight: "bold", color: "#22384f", marginTop: "1px" }, value));
    metaGroup.appendChild(item);
  }
  metaRow.appendChild(metaGroup);
  header.appendChild(metaRow);
  root.appendChild(header);

  // Billed to / supplier block.
  const partyBlock = el("div", { marginTop: "16px" });
  partyBlock.appendChild(el("div",
    { fontSize: "12.5px", fontWeight: "bold", letterSpacing: "0.4px", color: ACCENT, textTransform: "uppercase" },
    ar ? (data.kind === "sales" ? "فاتورة إلى" : "المورد") : (data.kind === "sales" ? "Billed To" : "Supplier")));
  partyBlock.appendChild(el("div", { fontSize: "19px", fontWeight: "bold", color: "#22384f", marginTop: "4px" }, data.partyName));
  if (data.partyPhone) partyBlock.appendChild(el("div", { fontSize: "13.5px", color: MUTED }, `${ar ? "الهاتف" : "Phone"}: ${data.partyPhone}`));
  if (data.partyAddress) partyBlock.appendChild(el("div", { fontSize: "13.5px", color: MUTED }, `${ar ? "العنوان" : "Address"}: ${data.partyAddress}`));
  if (data.partyTaxNumber) partyBlock.appendChild(el("div", { fontSize: "13.5px", color: MUTED }, `${ar ? "الرقم الضريبي" : "Tax No."}: ${data.partyTaxNumber}`));
  root.appendChild(partyBlock);

  // Goods heading so it is immediately clear which goods this document covers.
  root.appendChild(el("div",
    { fontSize: "17px", fontWeight: "bold", color: ACCENT_DARK, marginTop: "18px", borderInlineStart: `4px solid ${ACCENT}`, paddingInlineStart: "10px" },
    ar
      ? (data.kind === "sales" ? "تفاصيل البضاعة المباعة" : "تفاصيل البضاعة المشتراة")
      : (data.kind === "sales" ? "Goods Sold" : "Goods Purchased")));

  // Lines table with blue header (Manager style), columns sized to the page.
  const table = el("table", { width: "100%", borderCollapse: "collapse", marginTop: "10px", tableLayout: "fixed" });
  addColumns(table, [5, 32, 10, 8, 15, 10, 20]);
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  const headers: Array<[string, string]> = [
    [ar ? "م" : "No.", "start"],
    [ar ? "الصنف" : "Item Name", "start"],
    [ar ? "الكمية" : "Qty", "end"],
    [ar ? "الوحدة" : "Unit", "end"],
    [ar ? "سعر الوحدة" : "Unit Price", "end"],
    [ar ? "الخصم" : "Discount", "end"],
    [ar ? "الإجمالي" : "Total", "end"],
  ];
  for (const [label, align] of headers) {
    const th = el("th", {
      background: ACCENT, color: "#ffffff", padding: "10px 10px", fontSize: "13.5px", fontWeight: "bold", overflowWrap: "anywhere", whiteSpace: "normal",
      textAlign: align as CanvasTextAlign, border: `1px solid ${ACCENT}`,
    }, label);
    if (align === "end") th.className = "inv-num";
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  data.lines.forEach((line, index) => {
    const tr = document.createElement("tr");
    if (index % 2 === 1) tr.style.background = ZEBRA;
    const cell = (text: string, align: "start" | "end", bold = false, negative = false, numeric = false) => {
      const td = el("td", {
        padding: "9px 12px", fontSize: "14.5px", color: negative ? NEGATIVE : "#26384d", overflowWrap: "anywhere", whiteSpace: "normal",
        textAlign: align as CanvasTextAlign, border: `1px solid ${BORDER}`, verticalAlign: "top",
        fontWeight: bold ? "bold" : "normal",
      }, text);
      if (numeric) td.className = "inv-num";
      tr.appendChild(td);
      return td;
    };
    cell(String(index + 1), "start");
    const nameCell = el("td", {
      padding: "9px 12px", fontSize: "14.5px", color: "#26384d", overflowWrap: "anywhere", whiteSpace: "normal",
      border: `1px solid ${BORDER}`, verticalAlign: "top",
    });
    const nameWrapStyle: Partial<CSSStyleDeclaration> = line.imageUrl
      ? { display: "flex", alignItems: "flex-start", gap: "9px" }
      : {};
    const nameWrap = el("div", nameWrapStyle);
    if (line.imageUrl) {
      const thumb = el("img", {
        display: "block", width: "38px", height: "38px", flexShrink: "0",
        objectFit: "cover", borderRadius: "5px", border: `1px solid ${BORDER}`, background: "#ffffff",
      });
      thumb.src = line.imageUrl;
      thumb.alt = "";
      nameWrap.appendChild(thumb);
    }
    const nameText = el("div", {});
    nameText.appendChild(document.createTextNode(line.name));
    if (line.variant) {
      nameText.appendChild(el("div", { fontSize: "12px", color: MUTED, marginTop: "2px" }, line.variant));
    }
    nameWrap.appendChild(nameText);
    nameCell.appendChild(nameWrap);
    tr.appendChild(nameCell);
    cell(qty(line.quantity), "end", false, line.quantity < 0, true);
    cell(line.unit || "—", "end", false, false, true);
    cell(money(line.unitPrice), "end", false, line.unitPrice < 0, true);
    cell(line.discount > 0 ? money(line.discount) : "—", "end", false, line.discount < 0, true);
    cell(money(line.total), "end", true, line.total < 0, true);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  root.appendChild(table);

  // Totals box.
  const totalsWrap = el("div", { display: "flex", justifyContent: "flex-end", marginTop: "18px" });
  const totals = el("div", { width: "360px", maxWidth: "100%" });
  const totalRow = (label: string, value: string, strong = false, highlighted = false, toneColor?: string, negative = false) => {
    const row = el("div", {
      display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "16px",
      padding: "7px 10px", fontSize: strong ? "17px" : "14.5px",
      fontWeight: strong ? "bold" : "normal",
      color: negative ? NEGATIVE : toneColor || (highlighted ? ACCENT_DARK : "#33475e"),
      background: highlighted ? ACCENT_TINT_STRONG : "transparent",
      borderBottom: highlighted ? "none" : `1px dashed ${BORDER}`,
      borderRadius: highlighted ? "4px" : "0",
      marginTop: highlighted ? "4px" : "0",
    });
    row.append(el("span", { whiteSpace: "nowrap" }, label), el("span", { whiteSpace: "nowrap", flexShrink: "0" }, value));
    totals.appendChild(row);
  };
  totalRow(ar ? "الإجمالي الفرعي" : "Subtotal", `${money(subtotal)} ${curr}`, false, false, undefined, subtotal < 0);
  if (discountTotal > 0) totalRow(ar ? "خصم البنود" : "Line Discounts", `${money(discountTotal)} ${curr}`, false, false, undefined, discountTotal < 0);
  if (headerDiscount > 0) totalRow(ar ? "خصم الفاتورة" : "Invoice Discount", `${money(headerDiscount)} ${curr}`, false, false, undefined, headerDiscount < 0);
  for (const cost of additionalCosts) totalRow(cost.label, `${money(cost.amount)} ${curr}`, false, false, undefined, cost.amount < 0);
  if (taxAmount > 0) totalRow(ar ? "الضريبة" : "Tax", `${money(taxAmount)} ${curr}`, false, false, undefined, false);
  totalRow(ar ? "الإجمالي" : "Total", `${money(grandTotal)} ${curr}`, true, true, undefined, grandTotal < 0);
  if (data.paid !== undefined && ((data.paid || 0) > 0 || (data.payments?.length || 0) > 0)) totalRow(ar ? "المدفوع" : "Paid", `${money(data.paid)} ${curr}`, false, false, "#1d4e79", (data.paid || 0) < 0);
  if ((data.journalSettled || 0) > 0) totalRow(ar ? "منها تسويات قيود يدوية" : "Of which manual journal settlements", `${money(data.journalSettled || 0)} ${curr}`, false, false, MUTED, false);
  if (data.outstanding !== undefined) totalRow(ar ? "المستحق" : "Due Amount", `${money(data.outstanding)} ${curr}`, true, false, "#1d4e79", data.outstanding < 0);
  totalsWrap.appendChild(totals);
  root.appendChild(totalsWrap);

  // Actual settlements made against this invoice, voucher by voucher.
  // No settlements: the whole section is omitted and only the outstanding
  // total above remains.
  if (data.payments && data.payments.length > 0) {
    root.appendChild(el("div",
      { fontSize: "17px", fontWeight: "bold", color: ACCENT_DARK, marginTop: "28px", borderInlineStart: `4px solid ${ACCENT}`, paddingInlineStart: "10px" },
      ar
        ? (data.kind === "sales" ? "التحصيلات التي تمت على هذه الفاتورة" : "السدادات التي تمت على هذه الفاتورة")
        : (data.kind === "sales" ? "Collections Made Against This Invoice" : "Payments Made Against This Invoice")));
    {
      const payTable = el("table", { width: "100%", borderCollapse: "collapse", marginTop: "10px", tableLayout: "fixed" });
      addColumns(payTable, [6, 24, 20, 28, 22]);
      const payHead = document.createElement("thead");
      const payHeadRow = document.createElement("tr");
      const payHeaders: Array<[string, string]> = [
        [ar ? "م" : "No.", "start"],
        [ar ? "رقم السند" : "Voucher No.", "start"],
        [ar ? "التاريخ" : "Date", "start"],
        [ar ? "المبلغ المسدد" : "Amount Paid", "end"],
        [ar ? "الحالة" : "Status", "end"],
      ];
      for (const [label, align] of payHeaders) {
        const th = el("th", {
          background: ACCENT, color: "#ffffff", padding: "8px 12px", fontSize: "13.5px", fontWeight: "bold", overflowWrap: "anywhere", whiteSpace: "normal",
          textAlign: align as CanvasTextAlign, border: `1px solid ${ACCENT}`,
        }, label);
        if (align === "end") th.className = "inv-num";
        payHeadRow.appendChild(th);
      }
      payHead.appendChild(payHeadRow);
      payTable.appendChild(payHead);
      const payBody = document.createElement("tbody");
      let paidSum = 0;
      data.payments.forEach((payment, index) => {
        paidSum += payment.amount || 0;
        const tr = document.createElement("tr");
        if (index % 2 === 1) tr.style.background = ZEBRA;
        const cells: Array<[string, string, boolean]> = [
          [String(index + 1), "start", false],
          [payment.number, "start", false],
          [payment.dateLabel, "start", false],
          [`${money(payment.amount)} ${curr}`, "end", payment.amount < 0],
          [payment.statusLabel || "—", "end", false],
        ];
        for (const [text, align, negative] of cells) {
          const td = el("td", {
            padding: "8px 10px", fontSize: "13.5px", color: negative ? NEGATIVE : "#26384d", overflowWrap: "anywhere", whiteSpace: "normal",
            textAlign: align as CanvasTextAlign, border: `1px solid ${BORDER}`, verticalAlign: "top",
          }, text);
          if (align === "end") td.className = "inv-num";
          tr.appendChild(td);
        }
        payBody.appendChild(tr);
      });
      const footRow = document.createElement("tr");
      const footLabel = el("td", {
        padding: "8px 12px", fontSize: "14px", fontWeight: "bold", color: ACCENT_DARK,
        border: `1px solid ${BORDER}`, background: ACCENT_TINT_STRONG,
      }, ar ? "إجمالي المسدد" : "Total Paid");
      footLabel.colSpan = 3;
      const footValue = el("td", {
        padding: "8px 12px", fontSize: "14px", fontWeight: "bold", color: paidSum < 0 ? NEGATIVE : "#1d4e79", textAlign: "end" as CanvasTextAlign,
        border: `1px solid ${BORDER}`, background: ACCENT_TINT_STRONG,
      }, `${money(paidSum)} ${curr}`);
      const footTail = el("td", { border: `1px solid ${BORDER}`, background: ACCENT_TINT_STRONG });
      footRow.append(footLabel, footValue, footTail);
      payBody.appendChild(footRow);
      payTable.appendChild(payBody);
      root.appendChild(payTable);
    }
  }

  const cleanNotes = data.notes
    ? data.notes.split(" | ").map(segment => segment.trim()).filter(segment => segment && !/^(Imported from Manager|Manager (API|source))/i.test(segment) && !/source (status|balance due|line item IDs)/i.test(segment)).join(" | ")
    : "";
  if (cleanNotes) {
    const notes = el("div", { marginTop: "22px", fontSize: "13.5px", color: MUTED });
    notes.append(el("span", { fontWeight: "bold", color: "#33475e" }, `${ar ? "ملاحظات" : "Notes"}: `), document.createTextNode(cleanNotes));
    root.appendChild(notes);
  }

  // Thank-you + signatures.
  root.appendChild(el("div",
    { textAlign: "center", marginTop: "38px", fontSize: "16px", fontStyle: "italic", color: ACCENT_DARK },
    ar ? "شكراً لتعاملكم معنا" : "Thank you for your business"));
  if (options?.shared) {
    appendCompanyFooter(root, companyName, data.companyAddress, data.companyTaxNumber, ar);
  } else {
    const signatures = el("div", { display: "flex", justifyContent: "space-between", gap: "48px", marginTop: "52px" });
    for (const label of [
      data.kind === "purchase" ? (ar ? "توقيع المورد" : "Supplier Signature") : (ar ? "توقيع العميل" : "Customer Signature"),
      ar ? "توقيع الشركة" : "Authorized Signature",
    ]) {
      const box = el("div", { width: "240px", textAlign: "center" });
      box.appendChild(el("div", { borderTop: `1px solid ${MUTED}`, paddingTop: "8px", fontSize: "13px", color: MUTED }, label));
      signatures.appendChild(box);
    }
    root.appendChild(signatures);
  }

  return root;
}

function withDocumentElement<T>(built: HTMLElement, run: (element: HTMLElement) => Promise<T>): Promise<T> {
  const element = built;
  Object.assign(element.style, { position: "fixed", left: "-10000px", top: "0" });
  document.body.appendChild(element);
  return run(element).finally(() => element.remove());
}

/** Share the clean invoice exactly as printed as "customer name - dd-mm-yyyy.pdf". */
export async function shareInvoiceDocument(data: InvoiceDocumentData, format: ShareDocumentFormat = "pdf"): Promise<"shared" | "downloaded" | "cancelled" | "printed"> {
  const filename = buildDocumentShareFilename(
    data.partyName,
    data.documentDateLabel,
    data.language === "ar" ? "فاتورة" : "Invoice",
  );
  // Sent copies use the same full invoice layout as the printed document
  // (signature boxes included) rather than a reduced shared variant.
  return withDocumentElement(buildInvoiceDocumentElement(data), element =>
    format === "image" ? shareElementAsImage(element, filename) : shareElementAsPdf(element, filename)
  );
}

/** Open the clean document as a text-selectable A4 print document. */
export function printInvoiceDocument(data: InvoiceDocumentData): Promise<boolean> {
  return withDocumentElement(buildInvoiceDocumentElement(data), element => printInlineElementAsA4(element, data.documentNumber));
}

/* ------------------------------------------------------------------ */
/* Party account statement — same formal document family as invoices.  */
/* ------------------------------------------------------------------ */

export type StatementDocumentRow = {
  dateLabel: string;
  number: string;
  typeLabel: string;
  description?: string;
  debit: number;
  credit: number;
  balance: number;
  currency: string;
};

export type StatementDocumentTotals = {
  currency: string;
  debit: number;
  credit: number;
  balance: number;
};

export type StatementDocumentData = {
  language: "ar" | "en";
  companyName: string;
  companyAddress?: string | null;
  companyTaxNumber?: string | null;
  logoUrl?: string;
  partyName: string;
  partyCode: string;
  partyKindLabel: string;
  /** Raw party kind ("customer"|"supplier"|"both"|"subcontractor") used to
   *  sign the running/closing balances by party nature. */
  partyKind?: string;
  partyPhone?: string | null;
  partyEmail?: string | null;
  partyTaxNumber?: string | null;
  partyAddress?: string | null;
  creditLimitLabel?: string;
  generatedAtLabel: string;
  rows: StatementDocumentRow[];
  totalsByCurrency: StatementDocumentTotals[];
};

export function buildStatementDocumentElement(data: StatementDocumentData, options?: { shared?: boolean }): HTMLElement {
  const ar = data.language === "ar";
  const locale = ar ? "en-US" : "en-US";
  // Isolate negative numbers so the minus stays before the digits in RTL
  // documents (otherwise bidi renders "-1,234.00" as "1,234.00-").
  const isolate = (s: string) => (s.startsWith("-") ? `\u2066${s}\u2069` : s);
  const money = (value: number) =>
    isolate(new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value || 0));
  const ACCENT = "#2f6fb2";
  const ACCENT_DARK = "#1d4e79";
  const ACCENT_TINT_STRONG = "#d9e4f0";
  const companyName = data.companyName?.trim() ? data.companyName : "MS Factory";

  const root = el("div", {
    width: "794px",
    padding: "20px 40px 32px",
    background: "#ffffff",
    color: "#1f2937",
    fontFamily: "'Times New Roman', Times, serif",
    fontSize: "15px",
    lineHeight: "1.55",
    boxSizing: "border-box",
  });
  root.dir = ar ? "rtl" : "ltr";
  root.lang = data.language;

  // Header: centered company brand (logo above the name), then a
  // distributed row with the document title on one side and meta on the other.
  const header = el("div", { paddingBottom: "12px", borderBottom: `3px solid ${ACCENT}` });
  header.className = "inv-doc-header";
  const brand = el("div", { display: "flex", flexDirection: "column", alignItems: "center", gap: "5px", textAlign: "center" });
  brand.className = "inv-doc-brand";
  const img = el("img", { display: "block", height: "56px", width: "220px", maxHeight: "56px", maxWidth: "220px", objectFit: "contain", objectPosition: "center center" });
  img.src = data.logoUrl || `${import.meta.env.BASE_URL}icons/ms-factory.svg`;
  img.alt = companyName;
  brand.appendChild(img);
  brand.appendChild(el("div", { fontSize: "21px", fontWeight: "bold", color: ACCENT_DARK, lineHeight: "1.2" }, companyName));
  const brandSub: string[] = [];
  if (data.companyAddress) brandSub.push(data.companyAddress);
  if (data.companyTaxNumber) brandSub.push(`${ar ? "الرقم الضريبي" : "Tax No."}: ${data.companyTaxNumber}`);
  if (brandSub.length) brand.appendChild(el("div", { fontSize: "12.5px", color: MUTED }, brandSub.join("  ·  ")));
  header.appendChild(brand);

  const metaRow = el("div", { display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "16px", flexWrap: "wrap", marginTop: "12px" });
  metaRow.className = "inv-doc-meta-row";
  metaRow.appendChild(el("div",
    { fontSize: "25px", fontWeight: "bold", color: ACCENT_DARK, lineHeight: "1.15" },
    ar ? "كشف حساب" : "Account Statement"));
  const metaGroup = el("div", { display: "flex", gap: "24px", flexWrap: "wrap" });
  const metaLines: Array<[string, string]> = [
    [ar ? "رقم الطرف" : "Party Code", data.partyCode],
    [ar ? "تاريخ الإعداد" : "Prepared On", data.generatedAtLabel],
  ];
  for (const [label, value] of metaLines) {
    const item = el("div", {});
    item.appendChild(el("div", { fontSize: "11.5px", fontWeight: "bold", color: MUTED }, label));
    item.appendChild(el("div", { fontSize: "14px", fontWeight: "bold", color: "#22384f", marginTop: "1px" }, value));
    metaGroup.appendChild(item);
  }
  metaRow.appendChild(metaGroup);
  header.appendChild(metaRow);
  root.appendChild(header);

  const partyBlock = el("div", { marginTop: "16px" });
  partyBlock.appendChild(el("div",
    { fontSize: "12.5px", fontWeight: "bold", letterSpacing: "0.4px", color: ACCENT, textTransform: "uppercase" },
    ar ? "بيانات الطرف" : "Party Details"));
  partyBlock.appendChild(el("div", { fontSize: "19px", fontWeight: "bold", color: "#22384f", marginTop: "4px" }, data.partyName));
  const partyDetails: Array<[string, string | null | undefined]> = [
    [ar ? "التصنيف" : "Role", data.partyKindLabel],
    [ar ? "الهاتف" : "Phone", data.partyPhone],
    [ar ? "البريد الإلكتروني" : "Email", data.partyEmail],
    [ar ? "الرقم الضريبي" : "Tax No.", data.partyTaxNumber],
    [ar ? "العنوان" : "Address", data.partyAddress],
    [ar ? "الحد الائتماني" : "Credit Limit", data.creditLimitLabel],
  ];
  for (const [label, value] of partyDetails) {
    if (!value) continue;
    const line = el("div", { fontSize: "13.5px", color: MUTED, marginTop: "2px" });
    line.append(el("span", { fontWeight: "bold", color: "#33475e" }, `${label}: `), document.createTextNode(value));
    partyBlock.appendChild(line);
  }
  root.appendChild(partyBlock);

  root.appendChild(el("div",
    { fontSize: "17px", fontWeight: "bold", color: ACCENT_DARK, marginTop: "18px", borderInlineStart: `4px solid ${ACCENT}`, paddingInlineStart: "10px" },
    ar ? "تفاصيل الحركات" : "Statement Details"));

  // The currency column is only useful when the statement mixes currencies;
  // with a single currency it just wastes space (the totals below already
  // name it). Hide it then and give its share to the remaining columns.
  const statementCurrencies = new Set([
    ...data.rows.map(row => row.currency),
    ...data.totalsByCurrency.map(total => total.currency),
  ].filter(Boolean));
  const showCurrencyColumn = statementCurrencies.size > 1;

  const table = el("table", { width: "100%", borderCollapse: "collapse", marginTop: "10px", tableLayout: "fixed" });
  addColumns(table, showCurrencyColumn ? [5, 11, 21, 14, 12, 12, 14, 11] : [5, 13, 25, 16, 13, 13, 15]);
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  const headers: Array<[string, string]> = [
    [ar ? "م" : "No.", "start"],
    [ar ? "التاريخ" : "Date", "start"],
    [ar ? "المستند" : "Document", "start"],
    [ar ? "البيان" : "Description", "start"],
    [ar ? "مدين" : "Debit", "end"],
    [ar ? "دائن" : "Credit", "end"],
    [ar ? "الرصيد" : "Balance", "end"],
    ...(showCurrencyColumn ? [[ar ? "العملة" : "Currency", "end"] as [string, string]] : []),
  ];
  for (const [label, align] of headers) {
    const th = el("th", {
      background: ACCENT, color: "#ffffff", padding: "10px 10px", fontSize: "13.5px", fontWeight: "bold", overflowWrap: "anywhere", whiteSpace: "normal",
      textAlign: align as CanvasTextAlign, border: `1px solid ${ACCENT}`,
    }, label);
    if (align === "end") th.className = "inv-num";
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  if (data.rows.length === 0) {
    const tr = document.createElement("tr");
    const td = el("td", {
      padding: "14px 12px", fontSize: "14px", color: MUTED, textAlign: "center" as CanvasTextAlign,
      border: `1px solid ${BORDER}`,
    }, ar ? "لا توجد حركات مالية مرحّلة لهذا الطرف حتى الآن." : "No posted financial activity for this party yet.");
    td.colSpan = headers.length;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  data.rows.forEach((row, index) => {
    const tr = document.createElement("tr");
    if (index % 2 === 1) tr.style.background = ZEBRA;
    const cells: Array<[string, string, boolean, boolean]> = [
      [String(index + 1), "start", false, false],
      [row.dateLabel, "start", false, false],
      [row.number, "start", false, false],
      [row.description&&row.description!==row.typeLabel?row.typeLabel+" — "+row.description:row.typeLabel, "start", false, false],
      [row.debit > 0 ? money(row.debit) : "—", "end", false, row.debit < 0],
      [row.credit > 0 ? money(row.credit) : "—", "end", false, row.credit < 0],
      [money(partyDisplayBalance(row.balance, data.partyKind)), "end", true, partyDisplayBalance(row.balance, data.partyKind) < 0],
      ...(showCurrencyColumn ? [[currencyLabel(row.currency, ar), "end", false, false] as [string, string, boolean, boolean]] : []),
    ];
    for (const [text, align, bold, negative] of cells) {
      const td = el("td", {
        padding: "8px 10px", fontSize: "13.5px", color: negative ? NEGATIVE : "#26384d", overflowWrap: "anywhere", whiteSpace: "normal",
        textAlign: align as CanvasTextAlign, border: `1px solid ${BORDER}`, verticalAlign: "top",
        fontWeight: bold ? "bold" : "normal",
      }, text);
      if (align === "end") td.className = "inv-num";
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  root.appendChild(table);

  if (data.totalsByCurrency.length > 0) {
    root.appendChild(el("div",
      { fontSize: "17px", fontWeight: "bold", color: ACCENT_DARK, marginTop: "28px", borderInlineStart: `4px solid ${ACCENT}`, paddingInlineStart: "10px" },
      ar ? "الأرصدة الختامية" : "Closing Balances"));
    const totalsWrap = el("div", { display: "flex", justifyContent: "flex-end", marginTop: "12px" });
    const totals = el("div", { width: "430px" });
    for (const total of data.totalsByCurrency) {
      const row = el("div", {
        display: "flex", justifyContent: "space-between", gap: "16px", padding: "7px 10px",
        fontSize: "14.5px", color: "#33475e", borderBottom: `1px dashed ${BORDER}`,
      });
      row.append(
        el("span", { fontWeight: "bold", whiteSpace: "nowrap" }, currencyLabel(total.currency, ar)),
        el("span", { whiteSpace: "nowrap", color: total.debit < 0 ? NEGATIVE : undefined }, `${ar ? "مدين" : "Debit"}: ${money(total.debit)}`),
        el("span", { whiteSpace: "nowrap", color: total.credit < 0 ? NEGATIVE : undefined }, `${ar ? "دائن" : "Credit"}: ${money(total.credit)}`),
      );
      totals.appendChild(row);
      const closing = el("div", {
        display: "flex", justifyContent: "space-between", gap: "16px", padding: "8px 10px", marginTop: "4px",
        fontSize: "16px", fontWeight: "bold", color: ACCENT_DARK, background: ACCENT_TINT_STRONG, borderRadius: "8px",
      });
      const closingLabel = ar
        ? `الرصيد الختامي (${currencyLabel(total.currency, ar)})`
        : `Closing Balance (${currencyLabel(total.currency, ar)})`;
      closing.append(el("span", { whiteSpace: "nowrap" }, closingLabel), el("span", { whiteSpace: "nowrap", flexShrink: "0", color: partyDisplayBalance(total.balance, data.partyKind) < 0 ? NEGATIVE : undefined }, money(partyDisplayBalance(total.balance, data.partyKind))));
      totals.appendChild(closing);
    }
    totalsWrap.appendChild(totals);
    root.appendChild(totalsWrap);
  }

  root.appendChild(el("div",
    { fontSize: "12.5px", color: MUTED, marginTop: "34px" },
    ar ? `تم إعداد هذا الكشف بتاريخ ${data.generatedAtLabel} — يُرجى مراجعة أي ملاحظات مع إدارة الحسابات.`
      : `This statement was prepared on ${data.generatedAtLabel} — please contact Accounts for any queries.`));
  if (options?.shared) {
    appendCompanyFooter(root, companyName, data.companyAddress, data.companyTaxNumber, ar);
  } else {
    const signatures = el("div", { display: "flex", justifyContent: "flex-end", gap: "48px", marginTop: "52px" });
    const box = el("div", { width: "260px", textAlign: "center" });
    box.appendChild(el("div", { borderTop: `1px solid ${MUTED}`, paddingTop: "8px", fontSize: "13px", color: MUTED },
      ar ? "توقيع الشركة" : "Authorized Signature"));
    signatures.appendChild(box);
    root.appendChild(signatures);
  }

  return root;
}

/** Share the clean statement: native share sheet with the PDF file where the
 *  browser supports it (mobile), otherwise the text A4 print document. */
export async function shareStatementDocument(data: StatementDocumentData, format: ShareDocumentFormat = "pdf"): Promise<"shared" | "downloaded" | "cancelled" | "printed"> {
  const shareName = buildDocumentShareFilename(
    data.partyName,
    data.generatedAtLabel,
    data.language === "ar" ? "كشف حساب" : "Account statement",
  );
  return withDocumentElement(buildStatementDocumentElement(data, { shared: true }), element =>
    format === "image" ? shareElementAsImage(element, shareName) : shareElementAsPdf(element, shareName)
  );
}

/** Open the clean statement as a text-selectable A4 print document. */
export function printStatementDocument(data: StatementDocumentData, filename: string): Promise<boolean> {
  return withDocumentElement(buildStatementDocumentElement(data), element => printInlineElementAsA4(element, filename));
}
