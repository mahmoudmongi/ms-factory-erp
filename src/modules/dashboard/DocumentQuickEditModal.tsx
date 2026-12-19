import { useState } from "react";
import { Save, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";
import { formatDate, shortDocumentNumber } from "../../lib/format";

/**
 * In-dashboard quick edit for a DRAFT sales/purchase invoice. Opens directly on
 * the dashboard (no navigation away) so the owner can correct quantities, unit
 * prices and discounts with a mandatory reason, then save through the same
 * reasoned draft-line RPC the trading screens use. Deeper edits (item/variant/
 * unit/warehouse changes, returns, orders) stay on the dedicated screens.
 */
type QuickLine = {
  id: string;
  product_id: string;
  variant_id: string | null;
  product_name: string;
  variant_label: string;
  unit_code: string;
  conversion_to_base: string;
  quantity: string;
  unit_price: string;
  discount_amount: string;
  received_quantity: string;
  accepted_quantity: string;
  rejected_quantity: string;
};

type Props = {
  detail: any;
  canWrite: boolean;
  language: Language;
  onClose: () => void;
  onSaved: () => void;
};

export default function DocumentQuickEditModal({ detail, canWrite, language, onClose, onSaved }: Props) {
  const ar = language === "ar";
  const isPurchase = detail?.document_type === "purchase_invoice";
  const [lines, setLines] = useState<QuickLine[]>(() =>
    ((detail?.lines || []) as any[]).map((line) => ({
      id: line.id,
      product_id: line.product_id,
      variant_id: line.variant_id || null,
      product_name:
        (ar ? line.product?.name_ar : line.product?.name_en || line.product?.name_ar) ||
        line.product?.sku ||
        line.legacy_source_item_name ||
        "—",
      variant_label: [line.variant?.size_code, line.variant?.color_code].filter(Boolean).join(" / ") || "",
      unit_code: line.unit_code || "",
      conversion_to_base: String(line.conversion_to_base ?? 1),
      quantity: String(line.quantity ?? ""),
      unit_price: String(line.unit_price ?? ""),
      discount_amount: String(line.discount_amount ?? ""),
      received_quantity: String(line.received_quantity ?? line.quantity ?? ""),
      accepted_quantity: String(line.accepted_quantity ?? line.quantity ?? ""),
      rejected_quantity: String(line.rejected_quantity ?? 0),
    }))
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function updateLine(id: string, field: keyof QuickLine, value: string) {
    setLines((prev) =>
      prev.map((line) => {
        if (line.id !== id) return line;
        const next = { ...line, [field]: value };
        // Purchase invoices require quantity == received_quantity; keep them
        // in sync when the owner edits the quantity so the RPC guard passes.
        if (isPurchase && field === "quantity") next.received_quantity = value;
        return next;
      })
    );
  }

  async function save() {
    if (!canWrite || saving) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setError(ar ? "اكتب سبب التعديل لحفظ التغييرات." : "Enter a reason for the edit to save changes.");
      return;
    }
    if (!lines.length) {
      setError(ar ? "لا توجد بنود لحفظها." : "There are no lines to save.");
      return;
    }
    type Prepared = { line: QuickLine; quantity: number; unit_price: number; discount: number; received: number; accepted: number; rejected: number };
    const prepared: Prepared[] = [];
    for (const line of lines) {
      const quantity = Number(line.quantity);
      const unit_price = Number(line.unit_price);
      const discount = Number(line.discount_amount);
      if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unit_price) || unit_price < 0 || !Number.isFinite(discount) || discount < 0) {
        setError(ar ? "تحقق من الكمية وسعر الوحدة والخصم في كل بند." : "Check the quantity, unit price and discount on every line.");
        return;
      }
      if (isPurchase) {
        const received = Number(line.received_quantity);
        const accepted = Number(line.accepted_quantity);
        const rejected = Number(line.rejected_quantity);
        if (
          !Number.isFinite(received) || received <= 0 ||
          !Number.isFinite(accepted) || accepted < 0 ||
          !Number.isFinite(rejected) || rejected < 0 ||
          Math.abs(accepted + rejected - received) > 0.000001 ||
          Math.abs(received - quantity) > 0.000001
        ) {
          setError(ar ? "الكمية المرحلة يجب أن تساوي وارد المخزن، والمقبول + المرفوض = الوارد." : "The invoiced quantity must equal the received quantity, and accepted + rejected must equal received.");
          return;
        }
        if (discount > accepted * unit_price || (accepted === 0 ? discount !== 0 : accepted * unit_price - discount <= 0)) {
          setError(ar ? "قيمة البند بعد الخصم يجب أن تكون أكبر من صفر، والخصم لا يتجاوز قيمة البند." : "The line value after discount must be greater than zero and the discount cannot exceed the line value.");
          return;
        }
        prepared.push({ line, quantity, unit_price, discount, received, accepted, rejected });
      } else {
        if (discount > quantity * unit_price) {
          setError(ar ? "الخصم لا يتجاوز إجمالي البند (الكمية × السعر)." : "The discount cannot exceed the line total (quantity × price).");
          return;
        }
        prepared.push({ line, quantity, unit_price, discount, received: quantity, accepted: quantity, rejected: 0 });
      }
    }
    setSaving(true);
    setError("");
    try {
      for (const item of prepared) {
        const { error: rpcError } = await (supabase as any).rpc("update_draft_invoice_line_with_reason", {
          p_invoice_id: detail.id,
          p_line_id: item.line.id,
          p_product_id: item.line.product_id,
          p_variant_id: item.line.variant_id || null,
          p_quantity: item.quantity,
          p_unit_price: item.unit_price,
          p_discount_amount: item.discount,
          p_unit_code: item.line.unit_code,
          p_conversion_to_base: Number(item.line.conversion_to_base) || 1,
          p_received_quantity: isPurchase ? item.received : null,
          p_accepted_quantity: isPurchase ? item.accepted : null,
          p_rejected_quantity: isPurchase ? item.rejected : null,
          p_reason: trimmed,
        });
        if (rpcError) throw rpcError;
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true" aria-label={ar ? "تعديل مسودة الفاتورة" : "Edit draft invoice"}>
        <div className="document-detail-heading">
          <div>
            <span className="eyebrow">{ar ? "تعديل مسودة" : "Edit draft"}</span>
            <h2>{shortDocumentNumber(detail?.document_number || "")}</h2>
            <p>{formatDate(detail?.document_date || "")}</p>
          </div>
          <button type="button" className="catalog-button icon-only-action" onClick={onClose} disabled={saving} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"}><X size={17} /></button>
        </div>
        {error && <div className="auth-message error" role="alert">{error}</div>}
        <div className="table-wrap document-detail-lines">
          <table>
            <thead>
              <tr>
                <th>{ar ? "الصنف" : "Item"}</th>
                {isPurchase && <th>{ar ? "مقبول" : "Accepted"}</th>}
                {isPurchase && <th>{ar ? "مرفوض" : "Rejected"}</th>}
                <th>{ar ? "الكمية" : "Qty"}</th>
                <th>{ar ? "سعر الوحدة" : "Unit price"}</th>
                <th>{ar ? "الخصم" : "Discount"}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td data-label={ar ? "الصنف" : "Item"}>{line.product_name}{line.variant_label ? ` — ${line.variant_label}` : ""}</td>
                  {isPurchase && <td><input type="number" dir="ltr" min={0} step="any" value={line.accepted_quantity} onChange={(e) => updateLine(line.id, "accepted_quantity", e.target.value)} aria-label={ar ? "المقبول" : "Accepted"} /></td>}
                  {isPurchase && <td><input type="number" dir="ltr" min={0} step="any" value={line.rejected_quantity} onChange={(e) => updateLine(line.id, "rejected_quantity", e.target.value)} aria-label={ar ? "المرفوض" : "Rejected"} /></td>}
                  <td><input type="number" dir="ltr" min={0} step="any" value={line.quantity} onChange={(e) => updateLine(line.id, "quantity", e.target.value)} aria-label={ar ? "الكمية" : "Quantity"} /></td>
                  <td><input type="number" dir="ltr" min={0} step="any" value={line.unit_price} onChange={(e) => updateLine(line.id, "unit_price", e.target.value)} aria-label={ar ? "سعر الوحدة" : "Unit price"} /></td>
                  <td><input type="number" dir="ltr" min={0} step="any" value={line.discount_amount} onChange={(e) => updateLine(line.id, "discount_amount", e.target.value)} aria-label={ar ? "الخصم" : "Discount"} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label className="catalog-form-field" style={{ display: "block", margin: "10px 0" }}>
          <span style={{ display: "block", marginBottom: 4 }}>{ar ? "سبب التعديل" : "Reason for edit"} <span style={{ color: "#b91c1c" }}>*</span></span>
          <textarea dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} style={{ width: "100%", boxSizing: "border-box" }} />
        </label>
        <div className="catalog-form-actions document-detail-actions">
          <button type="button" className="catalog-button primary" onClick={() => void save()} disabled={saving || !canWrite}>
            <Save size={15} />{saving ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "حفظ التعديلات" : "Save changes")}
          </button>
          <button type="button" className="catalog-button" onClick={onClose} disabled={saving}>{ar ? "إلغاء" : "Cancel"}</button>
        </div>
      </div>
    </div>
  );
}
