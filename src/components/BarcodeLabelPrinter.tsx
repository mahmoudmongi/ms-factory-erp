import { useMemo, useState } from "react";
import { Printer, X } from "lucide-react";
import type { Language } from "../i18n";

type Item = { id: string; sku: string; name_ar: string; name_en: string | null; barcode: string | null };
type Variant = { id: string; product_id: string; size_code: string | null; color_code: string | null; barcode: string | null };
type LabelRow = { key: string; product: Item; variant: Variant | null; barcode: string; title: string; subtitle: string };

const PATTERNS = [
"212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212",
"112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131",
"311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321",
"112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121",
"313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
"314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114",
"122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212",
"124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113",
"114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"
];

function encodeCode128B(value: string): string | null {
  if (!value || !Array.from(value).every(ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 126)) return null;
  const codes = [104, ...Array.from(value, ch => ch.charCodeAt(0) - 32)];
  const checksum = codes[0] + codes.slice(1).reduce((sum, code, index) => sum + (index + 1) * code, 0);
  codes.push(checksum % 103, 106);
  let modules = "";
  for (const code of codes) {
    let bar = true;
    for (const width of PATTERNS[code]) {
      modules += (bar ? "1" : "0").repeat(Number(width));
      bar = !bar;
    }
  }
  return modules;
}

function Barcode({ value }: { value: string }) {
  const modules = useMemo(() => encodeCode128B(value), [value]);
  if (!modules) return null;
  const bars: Array<{ x: number; width: number }> = [];
  for (let i = 0; i < modules.length;) {
    if (modules[i] !== "1") { i++; continue; }
    const start = i;
    while (i < modules.length && modules[i] === "1") i++;
    bars.push({ x: start, width: i - start });
  }
  const quietZoneModules = 10;
  const widthModules = modules.length + quietZoneModules * 2;
  const widthMm = widthModules * 0.25;
  if (widthMm > 46) return null;
  return <svg className="barcode-label-svg" style={{ width: `${widthMm}mm`, height: "12mm" }} viewBox={`0 0 ${widthModules} 100`} preserveAspectRatio="none" role="img" aria-label={value} shapeRendering="crispEdges">
    {bars.map((bar, index) => <rect key={index} x={bar.x + quietZoneModules} y="0" width={bar.width} height="100" fill="#000" />)}
  </svg>;
}

export default function BarcodeLabelPrinter({ language, products, variants, onClose }: {
  language: Language; products: Item[]; variants: Variant[]; onClose: () => void;
}) {
  const ar = language === "ar";
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const rows = useMemo<LabelRow[]>(() => products.flatMap(product => {
    const title = ar ? product.name_ar : (product.name_en || product.name_ar);
    const productLabel: LabelRow[] = product.barcode ? [{
      key: product.id, product, variant: null, barcode: product.barcode, title, subtitle: product.sku
    }] : [];
    const variantLabels = variants.filter(v => v.product_id === product.id && v.barcode).map(variant => ({
      key: variant.id, product, variant, barcode: variant.barcode!, title,
      subtitle: [variant.size_code, variant.color_code].filter(Boolean).join(" / ")
    }));
    return [...productLabel, ...variantLabels];
  }), [products, variants, ar]);
  const selected = rows.filter(row => Number(quantities[row.key] || 0) > 0);
  const invalid = selected.filter(row => !encodeCode128B(row.barcode) || (encodeCode128B(row.barcode)!.length + 20) * 0.25 > 46);
  const labels = selected.filter(row => !invalid.includes(row)).flatMap(row =>
    Array.from({ length: Math.min(100, Math.max(0, Math.floor(Number(quantities[row.key] || 0)))) }, (_, index) => ({ ...row, copy: index + 1 }))
  );
  const setQty = (key: string, value: string) => setQuantities(current => ({ ...current, [key]: value }));
  return <div className="modal-backdrop barcode-label-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="catalog-modal barcode-label-modal" role="dialog" aria-modal="true" aria-labelledby="barcode-label-title">
      <style>{`
        .barcode-label-modal{width:min(760px,96vw);max-height:88vh;overflow:auto}
        .barcode-label-list{display:grid;gap:8px;margin:14px 0}
        .barcode-label-row{display:grid;grid-template-columns:auto minmax(0,1fr) 88px;gap:12px;align-items:center;border:1px solid var(--border-color,#d9dee8);border-radius:9px;padding:9px}
        .barcode-label-row input[type=number]{width:100%;min-width:0}
        .barcode-label-meta{min-width:0}.barcode-label-meta strong,.barcode-label-meta small{display:block;overflow-wrap:anywhere}
        .barcode-label-meta small{color:var(--muted,#667085);direction:ltr;text-align:start}
        .barcode-label-preview{display:flex;justify-content:center;align-items:center;background:#fff;padding:8px;margin-top:5px}
        .barcode-print-root{display:none}
        .barcode-label-svg{display:block;height:12mm;width:auto;max-width:46mm}
        @media print{
          @page{size:50mm 30mm;margin:0}
          body *{visibility:hidden!important}
          .barcode-print-root,.barcode-print-root *{visibility:visible!important}
          .barcode-print-root{display:block!important;position:fixed!important;inset:0!important;background:#fff!important;color:#000!important}
          .barcode-label-sheet{display:block!important}
          .barcode-label-print{box-sizing:border-box;width:50mm;height:30mm;padding:2mm 2mm 1mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1mm;overflow:hidden;break-after:page;page-break-after:always;font-family:Arial,sans-serif;text-align:center}
          .barcode-label-print:last-child{break-after:auto;page-break-after:auto}
          .barcode-label-print strong{font-size:8pt;line-height:1.1;max-width:46mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .barcode-label-print small{font-size:6pt;line-height:1;direction:ltr}
          .barcode-label-svg{height:12mm;width:auto;max-width:46mm}
        }
      `}</style>
      <div className="document-detail-heading"><h2 id="barcode-label-title"><Printer size={18} style={{ verticalAlign: "middle", marginInlineEnd: 8 }} />{ar ? "طباعة ملصقات الباركود" : "Print Barcode Labels"}</h2><button type="button" className="catalog-button" onClick={onClose}><X size={17} /></button></div>
      <p>{ar ? "اختر الأصناف أو المقاسات وأدخل عدد الملصقات. يتم استخدام Code 128 من الباركود المسجل للصنف أو المتغير." : "Choose items or variants and enter label quantities. Code 128 uses the barcode stored on each item or variant."}</p>
      {!rows.length && <div className="empty-state">{ar ? "لا توجد أصناف لها باركود مسجل." : "No items have a saved barcode."}</div>}
      <div className="barcode-label-list">{rows.map(row => {
        const code = encodeCode128B(row.barcode);
        const tooWide = !!code && (code.length + 20) * 0.25 > 46;
        return <div className="barcode-label-row" key={row.key}>
          <div className="barcode-label-meta"><strong>{row.title}</strong><small>{row.product.sku} · {row.subtitle || "—"} · {row.barcode}</small>
            {tooWide && <small style={{ color: "#b42318" }}>{ar ? "الباركود أطول من عرض الملصق؛ لن يتم ضغطه." : "Barcode exceeds label width; it will not be compressed."}</small>}
            {!code && <small style={{ color: "#b42318" }}>{ar ? "يجب أن يحتوي الباركود على أحرف إنجليزية أو أرقام أو رموز ASCII." : "Barcode must contain ASCII letters, digits or symbols."}</small>}
          </div>
          <div className="barcode-label-preview">{code && !tooWide ? <Barcode value={row.barcode} /> : <span>—</span>}</div>
          <input aria-label={ar ? `عدد ملصقات ${row.product.name_ar}` : `Label quantity for ${row.product.name_en || row.product.name_ar}`} type="number" min="0" max="100" step="1" value={quantities[row.key] || ""} onChange={event => setQty(row.key, event.target.value)} placeholder="0" />
        </div>;
      })}</div>
      {invalid.length > 0 && <p className="auth-message error">{ar ? `يوجد ${invalid.length} باركود غير صالح أو أطول من الملصق؛ صححها قبل الطباعة.` : `${invalid.length} barcode(s) are invalid or too wide; fix them before printing.`}</p>}
      <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={onClose}>{ar ? "إغلاق" : "Close"}</button><button type="button" className="catalog-button primary" disabled={!labels.length || invalid.length > 0} onClick={() => window.print()}><Printer size={15} />{ar ? `طباعة ${labels.length} ملصق` : `Print ${labels.length} labels`}</button></div>
    </div>
    <div className="barcode-print-root" aria-hidden="true"><div className="barcode-label-sheet">{labels.map((row, index) => <div className="barcode-label-print" key={`${row.key}-${row.copy}-${index}`}><strong>{row.title}</strong><Barcode value={row.barcode} /><small>{row.barcode}</small><small>{row.product.sku}{row.subtitle ? ` · ${row.subtitle}` : ""}</small></div>)}</div></div>
  </div>;
}
