import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Package, AlertTriangle, X } from "lucide-react";
import type { Language } from "../../i18n";

type ProductKind = "raw_material" | "accessory" | "finished_good" | "purchased_good";
type Variant = { size: string; color: string };
type Product = { sku: string; nameAr: string; nameEn: string; kind: ProductKind; unit: string; barcode: string; stock: number; minStock: number; variants?: Variant[] };

const initialProducts: Product[] = [
  { sku:"FAB-001", nameAr:"قماش ميلتون", nameEn:"Melton Fabric", kind:"raw_material", unit:"متر", barcode:"622100000001", stock:1250, minStock:200 },
  { sku:"FAB-002", nameAr:"قماش ليكرا", nameEn:"Lycra Fabric", kind:"raw_material", unit:"متر", barcode:"622100000002", stock:85, minStock:150 },
  { sku:"ACC-014", nameAr:"سوستة بلاستيك 20 سم", nameEn:"Plastic Zipper 20cm", kind:"accessory", unit:"قطعة", barcode:"622100000014", stock:3200, minStock:500 },
  { sku:"FG-102", nameAr:"تريننج رجالي أسود", nameEn:"Men's Black Tracksuit", kind:"finished_good", unit:"طقم", barcode:"622100000102", stock:74, minStock:30, variants:[{size:"S",color:"أسود"},{size:"M",color:"أسود"},{size:"L",color:"أسود"},{size:"XL",color:"أسود"}] },
  { sku:"BUY-021", nameAr:"تيشيرت جاهز أبيض", nameEn:"Ready-made White T-shirt", kind:"purchased_good", unit:"قطعة", barcode:"622100000021", stock:0, minStock:40 },
];

const copy = {
  ar: { title:"دليل الأصناف", subtitle:"إدارة الخامات والإكسسوارات والمنتجات الجاهزة والبضاعة المشتراة", add:"إضافة صنف", search:"ابحث بالكود أو الاسم أو الباركود...", all:"كل الأنواع", raw:"خامة", accessory:"إكسسوار", finished:"منتج مصنع", purchased:"بضاعة مشتراة", sku:"كود الصنف", name:"اسم الصنف", kind:"النوع", unit:"الوحدة", barcode:"الباركود", stock:"الرصيد", state:"حالة المخزون", total:"إجمالي الأصناف", low:"أصناف تحت حد الطلب", zero:"أصناف رصيدها صفر", create:"حفظ الصنف", cancel:"إلغاء", nameAr:"الاسم بالعربية", nameEn:"الاسم بالإنجليزية", minStock:"حد إعادة الطلب", variants:"المقاسات والألوان", variantCount:"متغير", sizes:"المقاسات (افصل بفاصلة)", colors:"الألوان (افصل بفاصلة)", variantTitle:"متغيرات الصنف", noVariants:"لم يتم تعريف متغيرات لهذا الصنف.", saved:"تمت إضافة الصنف إلى القائمة التجريبية.", empty:"لا توجد أصناف مطابقة لبحثك.", healthy:"متاح", lowState:"منخفض", out:"نفد", required:"أدخل كود الصنف والاسم العربي والوحدة." },
  en: { title:"Item Catalog", subtitle:"Manage raw materials, accessories, manufactured and purchased goods", add:"Add Item", search:"Search code, name or barcode...", all:"All types", raw:"Raw material", accessory:"Accessory", finished:"Manufactured", purchased:"Purchased good", sku:"Item Code", name:"Item Name", kind:"Type", unit:"Unit", barcode:"Barcode", stock:"On Hand", state:"Stock Status", total:"Total Items", low:"Below Reorder Level", zero:"Zero Stock", create:"Save Item", cancel:"Cancel", nameAr:"Arabic Name", nameEn:"English Name", minStock:"Reorder Level", variants:"Size / Color Variants", variantCount:"variant(s)", sizes:"Sizes (comma separated)", colors:"Colors (comma separated)", variantTitle:"Item Variants", noVariants:"No variants defined for this item.", saved:"Item added to the sample list.", empty:"No items match your search.", healthy:"Available", lowState:"Low", out:"Out", required:"Enter item code, Arabic name and unit." },
};

export default function ProductsPage({ language }: { language: Language }) {
  const ar = language === "ar";
  const t = copy[language];
  const [products, setProducts] = useState(initialProducts);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [formError, setFormError] = useState("");
  const [draft, setDraft] = useState({ sku:"", nameAr:"", nameEn:"", kind:"raw_material" as ProductKind, unit:ar ? "قطعة" : "Piece", barcode:"", minStock:"0", sizes:"", colors:"" });

  const filtered = useMemo(() => products.filter(p => {
    const matchesType = filter === "all" || p.kind === filter;
    const needle = query.trim().toLocaleLowerCase();
    const matchesQuery = !needle || [p.sku,p.nameAr,p.nameEn,p.barcode].some(v => v.toLocaleLowerCase().includes(needle));
    return matchesType && matchesQuery;
  }), [products, filter, query]);

  const lowCount = products.filter(p => p.stock > 0 && p.stock <= p.minStock).length;
  const zeroCount = products.filter(p => p.stock === 0).length;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.sku.trim() || !draft.nameAr.trim() || !draft.unit.trim()) { setFormError(t.required); return; }
    if (products.some(p => p.sku.toLowerCase() === draft.sku.trim().toLowerCase())) { setFormError(ar ? "كود الصنف مستخدم بالفعل." : "Item code already exists."); return; }
    const sizes = draft.sizes.split(",").map(v=>v.trim()).filter(Boolean);
    const colors = draft.colors.split(",").map(v=>v.trim()).filter(Boolean);
    const variants = draft.kind === "finished_good" ? sizes.flatMap(size=>colors.map(color=>({size,color}))) : [];
    setProducts(current => [{ sku:draft.sku.trim(), nameAr:draft.nameAr.trim(), nameEn:draft.nameEn.trim(), kind:draft.kind, unit:draft.unit.trim(), barcode:draft.barcode.trim(), stock:0, minStock:Math.max(0, Number(draft.minStock)||0), variants }, ...current]);
    setDraft({ sku:"", nameAr:"", nameEn:"", kind:"raw_material", unit:ar ? "قطعة" : "Piece", barcode:"", minStock:"0", sizes:"", colors:"" });
    setFormError("");
    setShowForm(false);
    window.alert(t.saved);
  }

  const kindLabel = (kind: ProductKind) => ({ raw_material:t.raw, accessory:t.accessory, finished_good:t.finished, purchased_good:t.purchased })[kind];

  return <section>
    <div className="module-toolbar">
      <div><h2>{t.title}</h2><p>{t.subtitle}</p></div>
      <div className="catalog-actions">
        <div style={{position:"relative",display:"flex",alignItems:"center"}}>
          <Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}} />
          <input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search} aria-label={t.search} />
        </div>
        <button className="catalog-button primary" onClick={()=>{setShowForm(true);setFormError("");}}><Plus size={16}/>{t.add}</button>
      </div>
    </div>
    <div className="catalog-summary">
      <article><span>{t.total}</span><strong>{products.length}</strong></article>
      <article><span>{t.low}</span><strong>{lowCount}</strong></article>
      <article><span>{t.zero}</span><strong>{zeroCount}</strong></article>
    </div>
    <div className="panel catalog-table-panel">
      <div className="module-toolbar" style={{padding:"15px 18px 0",margin:"0"}}>
        <div style={{display:"flex",alignItems:"center",gap:8,color:"#7e8ba2"}}><Package size={18}/><strong style={{color:"#26334a",fontSize:14}}>{ar ? "الأصناف المسجلة" : "Registered Items"}</strong></div>
        <select className="catalog-button" value={filter} onChange={e=>setFilter(e.target.value)} aria-label={t.all}>
          <option value="all">{t.all}</option><option value="raw_material">{t.raw}</option><option value="accessory">{t.accessory}</option><option value="finished_good">{t.finished}</option><option value="purchased_good">{t.purchased}</option>
        </select>
      </div>
      <div className="table-wrap"><table><thead><tr><th>{t.sku}</th><th>{t.name}</th><th>{t.kind}</th><th>{t.unit}</th><th>{t.barcode}</th><th>{t.stock}</th><th>{t.state}</th><th>{t.variants}</th></tr></thead>
        <tbody>{filtered.map(p => { const state = p.stock === 0 ? "out" : p.stock <= p.minStock ? "low" : "ok"; return <tr key={p.sku}>
          <td className="document-number">{p.sku}</td><td className="product-name-cell"><strong>{ar ? p.nameAr : (p.nameEn || p.nameAr)}</strong><small>{ar ? p.nameEn : p.nameAr}</small></td><td><span className="type-chip">{kindLabel(p.kind)}</span></td><td>{p.unit}</td><td>{p.barcode || "—"}</td><td>{p.stock.toLocaleString(ar ? "ar-EG" : "en-US")}</td><td><span className={`stock-pill ${state === "ok" ? "" : state}`}>{state === "ok" ? t.healthy : state === "low" ? t.lowState : t.out}</span></td><td>{p.variants?.length ? <button className="catalog-button" style={{padding:"5px 8px",fontSize:11}} onClick={()=>setSelectedProduct(p)}>{p.variants.length} {t.variantCount}</button> : "—"}</td>
        </tr>; })}</tbody>
      </table>{filtered.length===0 && <div className="empty-state"><AlertTriangle size={19}/><div>{t.empty}</div></div>}</div>
    </div>
    {selectedProduct && <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedProduct(null);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.variantTitle}</h2><p>{ar?selectedProduct.nameAr:(selectedProduct.nameEn||selectedProduct.nameAr)} · {selectedProduct.sku}</p></div><button className="catalog-button" onClick={()=>setSelectedProduct(null)} aria-label={t.cancel}><X size={17}/></button></div>{selectedProduct.variants?.length ? <div className="table-wrap"><table><thead><tr><th>{ar?"المقاس":"Size"}</th><th>{ar?"اللون":"Color"}</th></tr></thead><tbody>{selectedProduct.variants.map((v,i)=><tr key={i}><td>{v.size}</td><td>{v.color}</td></tr>)}</tbody></table></div> : <div className="empty-state">{t.noVariants}</div>}</div></div>}
    {showForm && <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowForm(false);}}>
      <div className="catalog-modal" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2 id="product-modal-title">{t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button" onClick={()=>setShowForm(false)} aria-label={t.cancel}><X size={17}/></button></div>
        <form onSubmit={submit}>
          <div className="catalog-form">
            <label>{t.sku}<input value={draft.sku} onChange={e=>setDraft({...draft,sku:e.target.value})} autoFocus /></label>
            <label>{t.kind}<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as ProductKind})}><option value="raw_material">{t.raw}</option><option value="accessory">{t.accessory}</option><option value="finished_good">{t.finished}</option><option value="purchased_good">{t.purchased}</option></select></label>
            <label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})} /></label>
            <label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})} /></label>
            <label>{t.unit}<input value={draft.unit} onChange={e=>setDraft({...draft,unit:e.target.value})} /></label>
            <label>{t.minStock}<input type="number" min="0" value={draft.minStock} onChange={e=>setDraft({...draft,minStock:e.target.value})} /></label>
            <label className="full">{t.barcode}<input dir="ltr" value={draft.barcode} onChange={e=>setDraft({...draft,barcode:e.target.value})} /></label>
            {draft.kind === "finished_good" && <><label>{t.sizes}<input value={draft.sizes} onChange={e=>setDraft({...draft,sizes:e.target.value})} placeholder="S, M, L, XL" /></label><label>{t.colors}<input value={draft.colors} onChange={e=>setDraft({...draft,colors:e.target.value})} placeholder={ar ? "أسود، أبيض، كحلي" : "Black, White, Navy"} /></label></>}
          </div>
          {formError && <div style={{marginTop:12,color:"#b23b46",fontSize:12}}>{formError}</div>}
          <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShowForm(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary"><Plus size={15}/>{t.create}</button></div>
        </form>
      </div>
    </div>}
  </section>;
}
