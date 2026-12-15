import { useEffect, useMemo, useState, type FormEvent } from "react";
import { shortDocumentNumber, formatDate } from "../../lib/format";
import { fmtQty } from "../../lib/money";
import { AlertTriangle, Camera, Package, Plus, Search, X, Pencil, Power, ArrowLeftRight, Printer, Layers, Save, Trash2 } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import DateRangeFilter from "../../components/DateRangeFilter";
import ExcelImportButton from "../../components/ExcelImportButton";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import { getErpScope, getDatabaseError, fetchAllRows, fetchRowsInChunks } from "../../lib/erp";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { deleteAttachment, isImageMime, listLatestAttachments, resolveAttachmentUrl, resolveProductImageUrls, uploadAttachment, type DocumentAttachment } from "../../lib/attachments";
import { AttachmentViewer, ProductImageButton, type AttachmentViewTarget } from "../../components/attachments";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import { movementTypeLabel } from "../../lib/labels";
import { downloadExcelFile } from "../../lib/export";
import { useCreateIntent } from "../../lib/createIntent";

type ProductRow = Tables<"products"> & { can_manufacture?: boolean | null; can_purchase_ready?: boolean | null };
type VariantRow = Tables<"product_variants">;
type UnitRow = Tables<"units_of_measure">;
type ProductUnitRow = Tables<"product_units">;
type ProductKind = string;
type ProductTypeOption={code:string;name_ar:string;name_en:string|null;is_active:boolean};
type ProductView = ProductRow & { variants: VariantRow[]; variant_count:number };
type WarehouseOption = {id:string;code:string;name_ar:string;name_en:string};

const copy = {
  ar: {
    title:"دليل الأصناف", subtitle:"إدارة الخامات والإكسسوارات والمنتجات المصنعة والبضاعة المشتراة",
    add:"إضافة صنف", edit:"تعديل الصنف", actions:"الإجراءات", deactivate:"إيقاف", activate:"تفعيل", update:"حفظ التعديلات", search:"ابحث بالكود أو الاسم أو الباركود...", all:"كل الأنواع",
    raw:"خامة", accessory:"إكسسوار", finished:"منتج مصنع", purchased:"بضاعة مشتراة",
    sku:"كود الصنف", warehouse:"المخزن الأساسي", autoSku:"سيتم توليد كود الصنف تلقائياً من كود الفرع والمخزن عند الحفظ.", name:"اسم الصنف", kind:"النوع", unit:"الوحدة الأساسية", barcode:"الباركود",
    reorder:"حد إعادة الطلب", canManufacture:"قابل للتصنيع", canPurchaseReady:"قابل للشراء جاهزاً", unclassified:"غير مصنّف", yesOpt:"نعم", noOpt:"لا", variants:"المقاسات والألوان", unitMappings:"وحدات التحويل", conversion:"معامل التحويل إلى الوحدة الأساسية",purchaseUnit:"وحدة شراء",salesUnit:"وحدة بيع",addUnit:"إضافة وحدة",saveUnit:"حفظ التحويل",noMappings:"لا توجد وحدات تحويل إضافية.", total:"إجمالي الأصناف", active:"أصناف نشطة",
    create:"حفظ الصنف", cancel:"إلغاء", nameAr:"الاسم بالعربية", nameEn:"الاسم بالإنجليزية",
    sizes:"المقاسات (افصل بفاصلة)", colors:"الألوان (افصل بفاصلة)", variantCount:"متغير",size:"المقاس",color:"اللون",addVariant:"إضافة متغير",saveBarcode:"حفظ الباركود",movement:"حركة الصنف",movements:"الحركات",movementReport:"تقرير حركة الصنف",runningBalance:"الرصيد التراكمي",sourceDocument:"المستند المصدر",noMovements:"لا توجد حركات لهذا الصنف.",
    noVariants:"لا توجد متغيرات", required:"أدخل كود الصنف والاسم العربي والوحدة.",
    duplicate:"كود الصنف مستخدم بالفعل.", saved:"تم حفظ الصنف في قاعدة البيانات.",
    empty:"لا توجد أصناف مطابقة.", loading:"جارٍ تحميل الأصناف...",
    loadError:"تعذر تحميل الأصناف. تحقق من صلاحيات الحساب والاتصال.",
    config:"إعدادات الاتصال بقاعدة البيانات غير مكتملة.",
    activeLabel:"نشط", inactiveLabel:"موقوف", noUnits:"لا توجد وحدات قياس نشطة. أضف الوحدات أولاً من الإعدادات.",
    notCalculated:"يُحسب بعد تفعيل حركات المخزون", variantsHint:"لإنشاء المقاسات والألوان، اكتب القيم وافصل بينها بفواصل.", printLabels:"طباعة باركود", barcodeMissing:"لا يوجد باركود لهذا الصنف. أضف باركود الصنف أولاً."
  },
  en: {
    title:"Item Catalog", subtitle:"Manage raw materials, accessories, manufactured and purchased goods",
    add:"Add Item", edit:"Edit Item", actions:"Actions", deactivate:"Deactivate", activate:"Activate", update:"Save Changes", search:"Search code, name or barcode...", all:"All types",
    raw:"Raw material", accessory:"Accessory", finished:"Manufactured", purchased:"Purchased good",
    sku:"Item Code", warehouse:"Default Warehouse", autoSku:"The item code is generated automatically from the branch and warehouse codes when saved.", name:"Item Name", kind:"Type", unit:"Base Unit", barcode:"Barcode",
    reorder:"Reorder Level", canManufacture:"Can be manufactured", canPurchaseReady:"Can be purchased ready", unclassified:"Unclassified", yesOpt:"Yes", noOpt:"No", variants:"Size / Color Variants", unitMappings:"Unit Conversions", conversion:"Conversion to base unit",purchaseUnit:"Purchase unit",salesUnit:"Sales unit",addUnit:"Add Unit",saveUnit:"Save Conversion",noMappings:"No additional units configured.", total:"Total Items", active:"Active Items",
    create:"Save Item", cancel:"Cancel", nameAr:"Arabic Name", nameEn:"English Name",
    sizes:"Sizes (comma separated)", colors:"Colors (comma separated)", variantCount:"variant(s)",size:"Size",color:"Color",addVariant:"Add Variant",saveBarcode:"Save Barcode",movement:"Item Movement",movements:"Movements",movementReport:"Item Movement Report",runningBalance:"Running Balance",sourceDocument:"Source Document",noMovements:"No movements for this item.",
    noVariants:"No variants", required:"Enter item code, Arabic name and base unit.",
    duplicate:"Item code already exists.", saved:"Item saved to the database.",
    empty:"No items match your search.", loading:"Loading items...",
    loadError:"Could not load items. Check account permissions and connection.",
    config:"Database connection is not configured.",
    activeLabel:"Active", inactiveLabel:"Inactive", noUnits:"No active units. Add units in settings first.",
    notCalculated:"Calculated after inventory movements are enabled", variantsHint:"Enter sizes and colors separated by commas.", printLabels:"Print barcode", barcodeMissing:"No barcode exists for this item. Add the item barcode first."
  }
};


const code39Patterns:Record<string,string>={
 "0":"nnnwwnwnn","1":"wnnwnnnnw","2":"nnwwnnnnw","3":"wnwwnnnnn","4":"nnnwwnnnw","5":"wnnwwnnnn","6":"nnwwwnnnn","7":"nnnwnnwnw","8":"wnnwnnwnn","9":"nnwwnnwnn",
 "A":"wnnnnwnnw","B":"nnwnnwnnw","C":"wnwnnwnnn","D":"nnnnwwnnw","E":"wnnnwwnnn","F":"nnwnwwnnn","G":"nnnnnwwnw","H":"wnnnnwwnn","I":"nnwnnwwnn","J":"nnnnwwwnn",
 "K":"wnnnnnnww","L":"nnwnnnnww","M":"wnwnnnnwn","N":"nnnnwnnww","O":"wnnnwnnwn","P":"nnwnwnnwn","Q":"nnnnnnwww","R":"wnnnnnwwn","S":"nnwnnnwwn","T":"nnnnwnwwn",
 "U":"wwnnnnnnw","V":"nwwnnnnnw","W":"wwwnnnnnn","X":"nwnnwnnnw","Y":"wwnnwnnnn","Z":"nwwnwnnnn",
 "-":"nwnnnnwnw",".":"wwnnnnwnn"," ":"nwwnnnwnn","$":"nwnwnwnnn","/":"nwnwnnnwn","+":"nwnnnwnwn","%":"nnnwnwnwn","*":"nwnnwnwnn"
};
function code39Svg(value:string){
 const text=value.trim().toUpperCase();
 if(!text||![...text].every(char=>char in code39Patterns)||text.includes("*"))return "";
 const encoded="*"+text+"*";let x=4;const bars:string[]=[];
 for(let index=0;index<encoded.length;index++){
  const pattern=code39Patterns[encoded[index]];
  for(let i=0;i<pattern.length;i++){
   const width=pattern[i]==="w"?3:1;
   if(i%2===0)bars.push(`<rect x="${x}" y="0" width="${width}" height="48" />`);
   x+=width;
  }
  if(index<encoded.length-1)x+=1;
 }
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x+4} 48" role="img" aria-label="${value}"><g fill="#111">${bars.join("")}</g></svg>`;
}
function escapePrintText(value:string){const entities:Record<string,string>={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};return value.replace(/[&<>"']/g,char=>entities[char]||char);}
export default function ProductsPage({ language,canWrite=false,isActive=true }: { language: Language; canWrite?:boolean; isActive?:boolean }) {
  const ar = language === "ar", t = copy[language];
  const [products, setProducts] = useState<ProductView[]>([]);
  const [productTotal,setProductTotal]=useState(0),[activeProductTotal,setActiveProductTotal]=useState(0),[variantTotal,setVariantTotal]=useState(0);
  const [productOffset,setProductOffset]=useState(0),[hasMoreProducts,setHasMoreProducts]=useState(false),[loadingMore,setLoadingMore]=useState(false);
  const productPageSize=100;
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [productTypes,setProductTypes]=useState<ProductTypeOption[]>([]);
  const [warehouses,setWarehouses]=useState<WarehouseOption[]>([]);
  const [query, setQuery] = useState("");
  const [dateRange,setDateRange]=useState({from:"",to:""});
  const [filter, setFilter] = useState("all");
  const [sortKey,setSortKey]=useState("balance");
  const [sortDirection,setSortDirection]=useState<"asc"|"desc">("desc");
  const [visibleColumns,setVisibleColumns]=useState<Record<string,boolean>>({image:true,sku:true,name:true,kind:true,unit:true,barcode:true,reorder:true,balance:true,variants:true,unitMappings:true,active:true,actions:true});
  const [showColumnPicker,setShowColumnPicker]=useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<ProductView | null>(null);
  const [movementProduct,setMovementProduct]=useState<ProductView | null>(null);
  const [productMovements,setProductMovements]=useState<any[]>([]);
  const [movementLoading,setMovementLoading]=useState(false);
  const [variantDraft,setVariantDraft]=useState({size:"",color:""});
  const [variantSaving,setVariantSaving]=useState(false);
  const [unitProduct,setUnitProduct]=useState<ProductView|null>(null);
  const [productUnits,setProductUnits]=useState<ProductUnitRow[]>([]);
  const [unitDraft,setUnitDraft]=useState({unit_code:"",conversion:"1",purchase:true,sales:true});
  const [unitSaving,setUnitSaving]=useState(false);
  const [editingId,setEditingId]=useState("");
  const [productImages,setProductImages]=useState<Record<string,string>>({});
  const [imageDeleteConfirm,setImageDeleteConfirm]=useState(false);
  const [productBalances,setProductBalances]=useState<Record<string,number>>({});
  const [imageViewer,setImageViewer]=useState<AttachmentViewTarget|null>(null);
  const [pendingImage,setPendingImage]=useState<File|null>(null);
  const [pendingImageUrl,setPendingImageUrl]=useState("");
  const [pendingImageDelete,setPendingImageDelete]=useState(false);
  const [editingImage,setEditingImage]=useState<DocumentAttachment|null>(null);
  const [editingImageUrl,setEditingImageUrl]=useState("");
  const [barcodeScannerOpen,setBarcodeScannerOpen]=useState(false);
  const [searchCameraOpen,setSearchCameraOpen]=useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState({ sku:"", warehouseId:"", nameAr:"", nameEn:"", kind:"raw_material" as ProductKind, unit:"", barcode:"", reorder:"0", sizes:"", colors:"", canManufacture:"", canPurchaseReady:"" });
  type ImportRow = { nameAr: string; nameEn: string; kind: string; unit: string; barcode: string; reorder: number; canManufacture: boolean | null; canPurchaseReady: boolean | null; error: string };
  const [importPreview, setImportPreview] = useState<{ fileName: string; rows: ImportRow[] } | null>(null);
  const [importWarehouseId, setImportWarehouseId] = useState("");
  const [importing, setImporting] = useState(false);
  const [columnPreferencesReady,setColumnPreferencesReady]=useState(false);

  const movementProductRows=productMovements.length?productMovements.reduce((rows:any,m:any)=>{const previous=rows.length?rows[rows.length-1].running:0;return [...rows,{...m,running:previous+Number(m.quantity_in||0)-Number(m.quantity_out||0)}];},[]):[];
  const movementProductTotals=productMovements.reduce((acc:any,m:any)=>({incoming:acc.incoming+Number(m.quantity_in||0),outgoing:acc.outgoing+Number(m.quantity_out||0)}),{incoming:0,outgoing:0});

  useEffect(()=>{
    if(!movementProduct||!supabase){setProductMovements([]);setMovementLoading(false);return;}
    let alive=true;setMovementLoading(true);
    void (async()=>{
      try{
        const scope=await getErpScope();
        const rows=await fetchAllRows((supabase as any).from("stock_movements").select("id,movement_date,movement_type,quantity_in,quantity_out,product_id,warehouse_id,unit_code,unit_cost,variant_id,source_document_id,purchase_receipt_id,purchase_return_id,sales_return_id,transfer_id,stock_count_id,production_order_id,production_receipt_id,subcontract_job_id,subcontract_job_receipt_id").eq("branch_id",scope.branchId).eq("product_id",movementProduct.id).order("movement_date",{ascending:true}).order("id"));
        const movements=(rows.data||[]) as any[];
        const docIds=[...new Set(movements.map(m=>m.source_document_id).filter(Boolean))];
        const docs=docIds.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("documents").select("id,document_number").in("id",chunk),docIds):{data:[],error:null};
        const docMap=new Map((docs.data||[]).map((d:any)=>[d.id,shortDocumentNumber(d.document_number)]));
        if(alive)setProductMovements(movements.map(m=>({...m,sourceLabel:m.source_document_id?(docMap.get(m.source_document_id)||"—"):"—"})));
      }catch{if(alive)setProductMovements([]);}
      finally{if(alive)setMovementLoading(false);}
    })();
    return ()=>{alive=false;};
  },[movementProduct]);

  useEffect(()=>{
    let alive=true;
    if(!supabase){setColumnPreferencesReady(true);return;}
    void (async()=>{
      try{
        const scope=await getErpScope();
        const {data,error}=await (supabase as any).from("profiles").select("ui_preferences").eq("id",scope.userId).maybeSingle();
        if(error)throw error;
        const saved=data?.ui_preferences?.tableColumns?.products;
        if(saved&&typeof saved==="object"&&!Array.isArray(saved))setVisibleColumns(current=>({...current,...saved}));
        if(alive)setColumnPreferencesReady(true);
      }catch{/* Do not overwrite profile preferences when their read fails. */}
    })();
    return ()=>{alive=false;};
  },[]);

  useEffect(()=>{
    if(!columnPreferencesReady||!supabase)return;
    let alive=true;
    void (async()=>{
      try{
        const scope=await getErpScope();
        const {data,error}=await (supabase as any).from("profiles").select("ui_preferences").eq("id",scope.userId).maybeSingle();
        if(error)throw error;
        const current=data?.ui_preferences&&typeof data.ui_preferences==="object"?data.ui_preferences:{};
        const next={...current,tableColumns:{...(current.tableColumns||{}),products:visibleColumns}};
        const result=await (supabase as any).from("profiles").update({ui_preferences:next}).eq("id",scope.userId);
        if(result.error)throw result.error;
      }catch{if(alive)window.dispatchEvent(new CustomEvent("ms-ui-preferences-sync-error"));}
    })();
    return ()=>{alive=false;};
  },[visibleColumns,columnPreferencesReady]);

  async function load(force=false) {
    if (!supabase) { setError(t.config); setLoading(false); return; }
    const client=supabase;
    setLoading(true); setError("");
    try {
      const scope=await getErpScope();
      const needle=query.trim().replace(/[,%()]/g," ").trim();
      const cacheKey="products:"+scope.userId+":"+scope.organizationId+":"+scope.branchId+":"+JSON.stringify({needle,filter,dateRange,sortKey,sortDirection});
      const snapshot=await getOrLoadCached(cacheKey,async()=>{
        // Reference data and the first filtered/sorted server page share one scoped snapshot.
        let productQuery=(client as any).from("product_register").select("*",{count:"exact"});
        if(filter!=="all")productQuery=productQuery.eq("product_kind",filter);
        if(dateRange.from)productQuery=productQuery.gte("created_at",dateRange.from+"T00:00:00");
        if(dateRange.to)productQuery=productQuery.lte("created_at",dateRange.to+"T23:59:59.999");
        if(needle){const clauses=["sku","name_ar","name_en","barcode"].map(column=>column+".ilike.%"+needle+"%");if(/^m-/i.test(needle)){const tail=needle.slice(2).trim();if(tail)clauses.push("sku.ilike.%"+tail+"%","barcode.ilike.%"+tail+"%");}productQuery=productQuery.or(clauses.join(","));}
        const sortColumns:Record<string,string>={sku:"sku",name:ar?"name_ar":"name_en",kind:"product_kind",unit:"base_unit",barcode:"barcode",reorder:"reorder_level",active:"is_active",variants:"variant_count",balance:"current_balance"};
        productQuery=productQuery.order(sortColumns[sortKey]||"sku",{ascending:sortDirection==="asc",nullsFirst:false}).order("id");
        const [p,u,w,pt,activeCount,variantCount] = await Promise.all([
          productQuery.range(0,productPageSize-1),
          fetchAllRows<UnitRow>(client.from("units_of_measure").select("*").eq("is_active",true).order("code")),
          fetchAllRows<WarehouseOption>(client.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")),
          fetchAllRows<ProductTypeOption>((client as any).from("product_types").select("code,name_ar,name_en,is_active").eq("organization_id",scope.organizationId).eq("is_active",true).order("code")),
          client.from("products").select("id",{count:"exact",head:true}).eq("is_active",true),
          client.from("product_variants").select("id",{count:"exact",head:true})
        ]);
        for (const result of [p,u,w,pt,activeCount,variantCount]) if(result.error) throw result.error;
        const productRows=(p.data||[]) as Array<ProductRow & {variant_count:number}>;
        const productIds=productRows.map(item=>item.id);
        const [variants,balanceRows]=await Promise.all([
          productIds.length
            ? fetchRowsInChunks<VariantRow>((chunk)=>client.from("product_variants").select("*").in("product_id",chunk),productIds)
            : {data:[],error:null},
          productIds.length?(client as any).rpc("product_branch_balances",{p_branch_id:scope.branchId,p_product_ids:productIds}):{data:[],error:null}
        ]);
        if(variants.error)throw variants.error;
        if(balanceRows.error)throw balanceRows.error;
        const balances:Record<string,number>={};
        for(const row of balanceRows.data||[])balances[row.product_id]=(balances[row.product_id]||0)+Number(row.quantity_on_hand||0);
        const variantsByProduct=new Map<string,VariantRow[]>();
        for(const variant of variants.data||[]){
          const rows=variantsByProduct.get(variant.product_id)||[];
          rows.push(variant);variantsByProduct.set(variant.product_id,rows);
        }
        return {
          products:productRows.map(item=>({...item,variants:variantsByProduct.get(item.id)||[]})),
          productTotal:p.count||0,activeProductTotal:activeCount.count||0,variantTotal:variantCount.count||0,
          units:u.data||[],productTypes:pt.data||[],warehouses:w.data||[],balances
        };
      },{force,ttlMs:5*60*1000});
      setProducts(snapshot.products);
      setProductTotal(snapshot.productTotal);setActiveProductTotal(snapshot.activeProductTotal);setVariantTotal(snapshot.variantTotal);
      setProductOffset(snapshot.products.length);setHasMoreProducts(snapshot.productTotal>snapshot.products.length);
      setUnits(snapshot.units);setProductTypes(snapshot.productTypes);setWarehouses(snapshot.warehouses);setProductBalances(snapshot.balances||{});
    } catch(loadError) {
      setError(getDatabaseError(loadError,language));
    } finally {
      setLoading(false);
    }
  }

  async function loadMoreProducts(){
    if(!supabase||loadingMore||!hasMoreProducts)return;
    setLoadingMore(true);setError("");
    try{
      const from=productOffset,to=from+productPageSize-1;
      const needle=query.trim().replace(/[,%()]/g," ").trim();
      let productQuery=(supabase as any).from("product_register").select("*");
      if(filter!=="all")productQuery=productQuery.eq("product_kind",filter);
      if(dateRange.from)productQuery=productQuery.gte("created_at",dateRange.from+"T00:00:00");
      if(dateRange.to)productQuery=productQuery.lte("created_at",dateRange.to+"T23:59:59.999");
      if(needle){const clauses=["sku","name_ar","name_en","barcode"].map(column=>column+".ilike.%"+needle+"%");if(/^m-/i.test(needle)){const tail=needle.slice(2).trim();if(tail)clauses.push("sku.ilike.%"+tail+"%","barcode.ilike.%"+tail+"%");}productQuery=productQuery.or(clauses.join(","));}
      const sortColumns:Record<string,string>={sku:"sku",name:ar?"name_ar":"name_en",kind:"product_kind",unit:"base_unit",barcode:"barcode",reorder:"reorder_level",active:"is_active",variants:"variant_count",balance:"current_balance"};
      const page=await productQuery.order(sortColumns[sortKey]||"sku",{ascending:sortDirection==="asc",nullsFirst:false}).order("id").range(from,to);
      if(page.error)throw page.error;
      const rows=(page.data||[]) as Array<ProductRow & {variant_count:number}>;
      const ids=rows.map(row=>row.id);
      const variantPage=ids.length?await fetchRowsInChunks<VariantRow>((chunk)=>(supabase as any).from("product_variants").select("*").in("product_id",chunk),ids):{data:[],error:null};
      if(variantPage.error)throw variantPage.error;
      const moreBalances:Record<string,number>={};
      if(ids.length){const scope=await getErpScope();const balancePage=await (supabase as any).rpc("product_branch_balances",{p_branch_id:scope.branchId,p_product_ids:ids});if(balancePage.error)throw balancePage.error;for(const row of balancePage.data||[])moreBalances[row.product_id]=(moreBalances[row.product_id]||0)+Number(row.quantity_on_hand||0);setProductBalances(current=>({...current,...moreBalances}));}
      const byProduct=new Map<string,VariantRow[]>();
      for(const variant of variantPage.data||[]){const list=byProduct.get(variant.product_id)||[];list.push(variant);byProduct.set(variant.product_id,list);}
      setProducts(current=>{const existing=new Set(current.map(row=>row.id));return [...current,...rows.filter(row=>!existing.has(row.id)).map(row=>({...row,variants:byProduct.get(row.id)||[]}))];});
      setProductOffset(from+rows.length);
      setHasMoreProducts(rows.length===productPageSize);
    }catch(loadError){setError(getDatabaseError(loadError,language));}
    finally{setLoadingMore(false);}
  }

  useErpRealtimeRefresh(() => { invalidateQueryCache("products:"); void load(true); }, ["stock_movements","warehouses","products","product_variants","units_of_measure","product_types"], isActive);
  useEffect(() => { const handle=window.setTimeout(()=>{ if(isActive) void load(true); },250); return ()=>window.clearTimeout(handle); }, [query,filter,dateRange.from,dateRange.to,sortKey,sortDirection,isActive]);
  useEffect(()=>{ let alive=true; if(!products.length){setProductImages({});return;} resolveProductImageUrls(products.map(p=>p.id)).then(map=>{if(alive)setProductImages(Object.fromEntries(map));}).catch(()=>{if(alive)setProductImages({});}); return ()=>{alive=false;}; },[products]);
  useEffect(()=>()=>{ if(pendingImageUrl) URL.revokeObjectURL(pendingImageUrl); },[pendingImageUrl]);

  const filtered=products;
  const sorted=useMemo(()=>sortKey==="balance"?[...products].sort((a,b)=>{const diff=Number(productBalances[a.id]||0)-Number(productBalances[b.id]||0);return (sortDirection==="asc"?diff:-diff)||a.sku.localeCompare(b.sku);}):products,[products,sortKey,sortDirection,productBalances]);
   const [shownRows,setShownRows]=useState(100);
   useEffect(()=>{setShownRows(100);},[query,filter,dateRange,sortKey,sortDirection]);
   const visibleProducts=useMemo(()=>sorted.slice(0,shownRows),[sorted,shownRows]);
  const kindLabel = (kind: string) => productTypes.find(type=>type.code===kind)?.[ar?"name_ar":"name_en"]||productTypes.find(type=>type.code===kind)?.name_ar||kind;

  const labels:Record<string,string>={image:ar?"الصورة":"Image",sku:t.sku,name:t.name,kind:t.kind,unit:t.unit,barcode:t.barcode,reorder:t.reorder,balance:ar?"الرصيد الحالي":"Current Balance",variants:t.variants,unitMappings:t.unitMappings,active:t.active,actions:t.actions};
  function toggleSort(key:string){if(sortKey!==key){setSortKey(key);setSortDirection("desc");}else if(sortDirection==="desc")setSortDirection("asc");else{setSortKey("balance");setSortDirection("desc");}}

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) { setError(t.config); return; }
    if ((editingId&&!draft.sku.trim()) || (!editingId&&!draft.warehouseId) || !draft.nameAr.trim() || !draft.unit) { setError(t.required); return; }
    const wantsImage = draft.kind==="finished_good"||draft.kind==="purchased_good";
    if (pendingImage && (!wantsImage || !isImageMime(pendingImage.type) || pendingImage.size<1 || pendingImage.size>20*1024*1024)) { setError(ar?"صورة الصنف يجب أن تكون ملف صورة بحجم لا يتجاوز 20 ميجابايت.":"The item image must be an image file up to 20 MB."); return; }
    const sizes = draft.sizes.split(",").map(v=>v.trim()).filter(Boolean);
    const colors = draft.colors.split(",").map(v=>v.trim()).filter(Boolean);
    const variants: Json[] = draft.kind === "finished_good"
      ? sizes.flatMap(size=>colors.length ? colors.map(color=>({size_code:size,color_code:color})) : [{size_code:size}])
      : [];
    setBusy(true); setError(""); setNotice("");
    let saveError: {code?:string;message:string}|null=null;
    let generatedSku="";
    let savedProductId=editingId;
    if(editingId){
      const result=await (supabase as any).from("products").update({
        sku:draft.sku.trim().toUpperCase(),name_ar:draft.nameAr.trim(),name_en:draft.nameEn.trim()||null,
        product_kind:draft.kind,base_unit:draft.unit,
        barcode:draft.barcode.trim()||null,reorder_level:Math.max(0,Number(draft.reorder)||0),
        can_manufacture:draft.canManufacture===""?null:draft.canManufacture==="true",
        can_purchase_ready:draft.canPurchaseReady===""?null:draft.canPurchaseReady==="true"
      }).eq("id",editingId);
      saveError=result.error;
    }else{
      const scope=await getErpScope();
      const result=await (supabase as any).rpc("create_product_for_warehouse", {
        p_organization_id:scope.organizationId,p_warehouse_id:draft.warehouseId,p_name_ar:draft.nameAr.trim(),
        p_name_en:draft.nameEn.trim(),p_product_kind:draft.kind,p_base_unit:draft.unit,
        p_barcode:draft.barcode.trim()||null,p_reorder_level:Math.max(0,Number(draft.reorder)||0),p_variants:variants as Json
      });
      saveError=result.error;
      generatedSku=result.data?.[0]?.sku||"";
      savedProductId=result.data?.[0]?.id||"";
      if(!saveError&&savedProductId){
        const flags=await (supabase as any).from("products").update({
          can_manufacture:draft.canManufacture===""?null:draft.canManufacture==="true",
          can_purchase_ready:draft.canPurchaseReady===""?null:draft.canPurchaseReady==="true"
        }).eq("id",savedProductId);
        if(flags.error)saveError=flags.error;
      }
    }
    if (saveError) {
      setError(saveError.code === "23505" ? t.duplicate : getDatabaseError(saveError,language));
    } else {
      let imageError="";
      if (pendingImage && wantsImage && savedProductId) {
        try {
          await uploadAttachment("product", savedProductId, pendingImage, ar?"صورة الصنف":"Product image");
          if (editingImage && editingImage.id) await deleteAttachment(editingImage).catch(()=>undefined);
        } catch { imageError=ar?"تم حفظ الصنف لكن تعذر رفع الصورة. افتح تعديل الصنف وارفع الصورة مرة أخرى.":"Item saved but the image could not be uploaded. Edit the item and upload the image again."; }
      } else if (pendingImageDelete && editingImage && editingImage.id) {
        await deleteAttachment(editingImage).catch(()=>undefined);
        setProductImages(previous=>{ const next={...previous}; delete next[editingId]; return next; });
      }
      setPendingImage(null); setPendingImageUrl(""); setPendingImageDelete(false); setEditingImage(null); setEditingImageUrl("");
      setNotice(editingId?(ar?"تم تحديث بيانات الصنف.":"Item updated."):(ar?("تم حفظ الصنف بالكود "+generatedSku):("Item saved with code "+generatedSku))); setShowForm(false);setEditingId("");
      setDraft({ sku:"", warehouseId:"", nameAr:"", nameEn:"", kind:"raw_material", unit:"", barcode:"", reorder:"0", sizes:"", colors:"", canManufacture:"", canPurchaseReady:"" });
      invalidateQueryCache("products:"); invalidateQueryCache("erp-reference:"); await load(true);
      if (imageError) setError(imageError);
    }
    setBusy(false);
  }

  async function deleteCurrentImage(){
    if(pendingImage){ setPendingImage(null); setPendingImageUrl(""); setImageDeleteConfirm(false); return; }
    if(!editingImage) return;
    // Defer deletion until the edit is saved successfully; cancelling the form keeps the image.
    setPendingImageDelete(true); setEditingImageUrl(""); setImageDeleteConfirm(false);
    setNotice(ar?"ستُحذف الصورة الحالية عند حفظ التعديلات. إلغاء النموذج سيبقيها كما هي.":"The current image will be deleted when you save. Cancelling the form keeps it unchanged.");
  }
  function openCreate(){setEditingId("");setDraft({sku:"",warehouseId:"",nameAr:"",nameEn:"",kind:"raw_material",unit:"",barcode:"",reorder:"0",sizes:"",colors:"",canManufacture:"",canPurchaseReady:""});setPendingImage(null);setPendingImageUrl("");setEditingImage(null);setEditingImageUrl("");setImageDeleteConfirm(false);setPendingImageDelete(false);setError("");setNotice("");setShowForm(true);}
 // Dashboard shortcut: same action as this page's own "Add item" button.
 useCreateIntent("newProduct", () => { if (canWrite) openCreate(); });
  function prepareProductImport(matrix: string[][], fileName: string) {
    const headers = (matrix[0] || []).map((h) => String(h || "").trim().toLowerCase());
    const findCol = (...aliases: string[]) => headers.findIndex((h) => aliases.includes(h));
    const cols = {
      nameAr: findCol("الاسم بالعربية", "name_ar", "الاسم", "name"),
      nameEn: findCol("الاسم بالإنجليزية", "name_en"),
      kind: findCol("النوع", "type", "product_kind", "kind"),
      unit: findCol("الوحدة الأساسية", "الوحدة", "unit", "base_unit"),
      barcode: findCol("الباركود", "barcode"),
      reorder: findCol("حد إعادة الطلب", "reorder", "reorder_level"),
      canManufacture: findCol("قابل للتصنيع", "can_manufacture"),
      canPurchaseReady: findCol("قابل للشراء جاهزاً", "قابل للشراء جاهزا", "can_purchase_ready"),
    };
    if (cols.nameAr < 0) { setError(ar ? "الملف يجب أن يحتوي عمود «الاسم بالعربية»." : "The file must include an Arabic name column."); return; }
    const parseFlag = (value: string): { value: boolean | null; invalid: boolean } => {
      const v = String(value || "").trim().toLowerCase();
      if (["نعم", "yes", "true", "1"].includes(v)) return { value: true, invalid: false };
      if (["لا", "no", "false", "0"].includes(v)) return { value: false, invalid: false };
      return v === "" ? { value: null, invalid: false } : { value: null, invalid: true };
    };
    const kindByLabel = (value: string): string => {
      const v = String(value || "").trim();
      if (!v) return "raw_material";
      const byCode = productTypes.find((x) => x.code === v);
      if (byCode) return byCode.code;
      const byLabel = productTypes.find((x) => x.name_ar === v || x.name_en === v);
      return byLabel?.code || v;
    };
    const unitCode = (value: string): string => {
      const v = String(value || "").trim();
      const byCode = units.find((x) => x.code === v);
      if (byCode) return byCode.code;
      const byName = units.find((x) => x.name_ar === v || x.name_en === v);
      return byName?.code || "";
    };
    const rows: ImportRow[] = matrix.slice(1)
      .filter((row) => row.some((c) => String(c || "").trim() !== ""))
      .map((row) => {
        const nameAr = String(row[cols.nameAr] || "").trim();
        const unit = cols.unit >= 0 ? unitCode(String(row[cols.unit] || "")) : "";
        const kind = cols.kind >= 0 ? kindByLabel(String(row[cols.kind] || "")) : "raw_material";
        const canManufacture = cols.canManufacture >= 0 ? parseFlag(String(row[cols.canManufacture] || "")) : { value: null, invalid: false };
        const canPurchaseReady = cols.canPurchaseReady >= 0 ? parseFlag(String(row[cols.canPurchaseReady] || "")) : { value: null, invalid: false };
        const reorderRaw = cols.reorder >= 0 ? String(row[cols.reorder] || "").trim() : "";
        const reorderInvalid = reorderRaw !== "" && !Number.isFinite(Number(reorderRaw));
        const error = !nameAr ? (ar ? "الاسم مطلوب" : "Name required")
          : !unit ? (ar ? "الوحدة مطلوبة أو غير معروفة" : "Unit required or unknown")
          : !productTypes.some((x) => x.code === kind) ? (ar ? "النوع غير معروف" : "Unknown type")
          : (canManufacture.invalid || canPurchaseReady.invalid) ? (ar ? "قيمة تصنيف غير مفهومة (نعم/لا)" : "Unrecognized classification value (yes/no)")
          : reorderInvalid ? (ar ? "حد إعادة طلب غير رقمي" : "Non-numeric reorder level") : "";
        return {
          nameAr, nameEn: cols.nameEn >= 0 ? String(row[cols.nameEn] || "").trim() : "",
          kind, unit, barcode: cols.barcode >= 0 ? String(row[cols.barcode] || "").trim() : "",
          reorder: reorderInvalid ? 0 : Math.max(0, Number(reorderRaw) || 0),
          canManufacture: canManufacture.value,
          canPurchaseReady: canPurchaseReady.value,
          error,
        };
      });
    if (!rows.length) { setError(ar ? "لا توجد صفوف بيانات في الملف." : "No data rows in the file."); return; }
    setImportWarehouseId(warehouses[0]?.id || "");
    setImportPreview({ fileName, rows });
  }
  async function confirmProductImport() {
    if (!supabase || !importPreview || !importWarehouseId) return;
    setImporting(true); setError("");
    try {
      const scope = await getErpScope();
      const errors: string[] = [];
      let inserted = 0;
      let failed = 0;
      for (const [index, row] of importPreview.rows.entries()) {
        if (row.error) { failed += 1; errors.push(`#${index + 2}: ${row.error}`); continue; }
        const result = await (supabase as any).rpc("create_product_for_warehouse", {
          p_organization_id: scope.organizationId, p_warehouse_id: importWarehouseId,
          p_name_ar: row.nameAr, p_name_en: row.nameEn, p_product_kind: row.kind,
          p_base_unit: row.unit, p_barcode: row.barcode || null, p_reorder_level: row.reorder, p_variants: [],
        });
        if (result.error) { failed += 1; errors.push(`#${index + 2}: ${result.error.code || "error"}`); continue; }
        // The item now exists: flag-update failures are warnings, not failed rows.
        inserted += 1;
        const newId = result.data?.[0]?.id;
        if (newId && (row.canManufacture !== null || row.canPurchaseReady !== null)) {
          const flags = await (supabase as any).from("products").update({ can_manufacture: row.canManufacture, can_purchase_ready: row.canPurchaseReady }).eq("id", newId);
          if (flags.error) errors.push(`#${index + 2}: classification flags not saved (${flags.error.code || "error"})`);
        }
      }
      const logResult = await (supabase as any).from("import_logs").insert({
        organization_id: scope.organizationId, branch_id: scope.branchId, user_id: scope.userId,
        entity_type: "products", file_name: importPreview.fileName,
        total_rows: importPreview.rows.length, inserted_rows: inserted, failed_rows: failed,
        status: failed === importPreview.rows.length ? "failed" : "completed",
        details: { errors: errors.slice(0, 50) },
      });
      if (logResult.error) errors.push(`import_logs: ${logResult.error.code || "error"}`);
      setImportPreview(null);
      setNotice(ar ? `تم استيراد ${inserted} صنف${failed ? ` وفشل ${failed}` : ""}.` : `Imported ${inserted} item(s)${failed ? `, ${failed} failed` : ""}.`);
      invalidateQueryCache("erp-reference:");
      await load(true);
    } catch {
      setError(getDatabaseError(null, language));
    } finally {
      setImporting(false);
    }
  }
  function openEdit(item:ProductView){setEditingId(item.id);setDraft({sku:item.sku,warehouseId:"",nameAr:item.name_ar,nameEn:item.name_en||"",kind:item.product_kind as ProductKind,unit:item.base_unit,barcode:item.barcode||"",reorder:String(item.reorder_level),sizes:"",colors:"",canManufacture:item.can_manufacture===null||item.can_manufacture===undefined?"":String(item.can_manufacture),canPurchaseReady:item.can_purchase_ready===null||item.can_purchase_ready===undefined?"":String(item.can_purchase_ready)});setPendingImage(null);setPendingImageUrl("");setEditingImage(null);setEditingImageUrl("");setImageDeleteConfirm(false);setPendingImageDelete(false);setError("");setNotice("");setShowForm(true); void (async()=>{ try{ const latest=await listLatestAttachments("product",[item.id]); const row=latest.get(item.id)||null; if(!row) return; const url=await resolveAttachmentUrl(row.storage_path); setEditingImage(row); setEditingImageUrl(url); }catch{ /* image is optional */ } })();}
  async function toggleActive(item:ProductView){if(!supabase||!canWrite)return;setBusy(true);setError("");setNotice("");const {error}=await supabase.from("products").update({is_active:!item.is_active}).eq("id",item.id);if(error)setError(getDatabaseError(error,language));else{invalidateQueryCache("products:");setNotice(ar?(item.is_active?"تم إيقاف الصنف.":"تم تفعيل الصنف."):(item.is_active?"Item deactivated.":"Item activated."));await load(true);}setBusy(false);}
  async function addVariant(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!supabase||!canWrite||!selected)return;
    const size=variantDraft.size.trim().toUpperCase(),color=variantDraft.color.trim().toUpperCase();
    if(!size||!color){setError(ar?"أدخل المقاس واللون حتى لا يتكرر المتغير.":"Enter both size and color to keep variants unique.");return;}
    if(selected.variants.some(v=>(v.size_code||"").toUpperCase()===size&&(v.color_code||"").toUpperCase()===color)){setError(ar?"هذا المقاس واللون مضافان بالفعل.":"This size and color already exist.");return;}
    setVariantSaving(true);setError("");
    const {data,error}=await supabase.from("product_variants").insert({product_id:selected.id,size_code:size,color_code:color,barcode:null,attributes:{}}).select("*").single();
    if(error)setError(error.code==="23505"?(ar?"هذا المقاس واللون مضافان بالفعل.":"This size and color already exist."):getDatabaseError(error,language));
    else{invalidateQueryCache("products:");const next={...selected,variants:[...selected.variants,data as VariantRow]};setSelected(next);setProducts(rows=>rows.map(item=>item.id===selected.id?next:item));setVariantDraft({size:"",color:""});setNotice(ar?"تمت إضافة المتغير.":"Variant added.");}
    setVariantSaving(false);
  }
  async function openUnitMappings(item:ProductView){
    if(!supabase)return;setError("");setUnitProduct(item);setProductUnits([]);
    const {data,error}=await supabase.from("product_units").select("*").eq("product_id",item.id).order("unit_code");
    if(error){setError(getDatabaseError(error,language));return;}
    const rows=(data||[]) as ProductUnitRow[];setProductUnits(rows);
    const first=units.find(unit=>unit.code!==item.base_unit&&!rows.some(row=>row.unit_code===unit.code));
    setUnitDraft({unit_code:first?.code||"",conversion:"1",purchase:true,sales:true});
  }
  async function addUnitMapping(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!supabase||!canWrite||!unitProduct)return;
    const conversion=Number(unitDraft.conversion);
    if(!unitDraft.unit_code||unitDraft.unit_code===unitProduct.base_unit||!Number.isFinite(conversion)||conversion<=0){setError(ar?"اختر وحدة مختلفة ومعامل تحويل أكبر من صفر.":"Choose a different unit and a conversion factor greater than zero.");return;}
    setUnitSaving(true);setError("");
    const {data,error}=await supabase.from("product_units").insert({product_id:unitProduct.id,unit_code:unitDraft.unit_code,conversion_to_base:conversion,is_base:false,is_purchase_unit:unitDraft.purchase,is_sales_unit:unitDraft.sales}).select("*").single();
    if(error)setError(error.code==="23505"?(ar?"وحدة التحويل مضافة بالفعل.":"This unit is already configured."):getDatabaseError(error,language));
    else{setProductUnits(rows=>[...rows,data as ProductUnitRow].sort((a,b)=>a.unit_code.localeCompare(b.unit_code)));const next=units.find(unit=>unit.code!==unitProduct.base_unit&&!productUnits.some(row=>row.unit_code===unit.code)&&unit.code!==unitDraft.unit_code);setUnitDraft({unit_code:next?.code||"",conversion:"1",purchase:true,sales:true});}
    setUnitSaving(false);
  }
  async function saveUnitMapping(row:ProductUnitRow){
    if(!supabase||!canWrite)return;setUnitSaving(true);setError("");
    const {error}=await supabase.from("product_units").update({conversion_to_base:row.conversion_to_base,is_purchase_unit:row.is_purchase_unit,is_sales_unit:row.is_sales_unit}).eq("id",row.id);
    if(error)setError(getDatabaseError(error,language));else setNotice(ar?"تم حفظ معامل التحويل.":"Conversion saved.");
    setUnitSaving(false);
  }

  function printLabels(item:ProductView){
    const labels=item.barcode?.trim()?[{barcode:item.barcode.trim(),detail:""}]:[];
    const supported=labels.filter(label=>code39Svg(label.barcode));
    if(!supported.length){setError(ar?"لا يوجد باركود صالح للطباعة. يدعم الملصق Code 39: الأرقام والحروف الإنجليزية الكبيرة وبعض الرموز.":"No printable barcode. Code 39 supports digits, uppercase English letters and selected symbols.");return;}
    const popup=window.open("","_blank","width=1000,height=750");
    if(!popup){setError(ar?"اسمح بفتح النوافذ المنبثقة لطباعة الملصقات.":"Allow pop-ups to print barcode labels.");return;}
    const title=escapePrintText(ar?item.name_ar:(item.name_en||item.name_ar));
    const cards=supported.map(label=>'<article class="label"><strong>'+title+'</strong><small>'+escapePrintText(shortDocumentNumber(item.sku))+(label.detail?' · '+escapePrintText(label.detail):'')+'</small>'+code39Svg(label.barcode)+'<b>'+escapePrintText(label.barcode)+'</b></article>').join("");
    const html='<!doctype html><html lang="'+(ar?'ar':'en')+'" dir="'+(ar?'rtl':'ltr')+'"><head><meta charset="utf-8"><title>'+escapePrintText(t.printLabels)+' - '+escapePrintText(shortDocumentNumber(item.sku))+'</title><style>@page{size:A4;margin:7mm}*{box-sizing:border-box}body{margin:0;font-family:"Times New Roman",serif;color:#111}.sheet{display:grid;grid-template-columns:repeat(3,50mm);grid-auto-rows:30mm;gap:2mm;justify-content:center;align-content:start}.label{width:50mm;height:30mm;border:1px dashed #aaa;padding:2mm 2.5mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden;break-inside:avoid}.label strong{font-size:9pt;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label small{font-size:7pt;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label svg{width:100%;height:13mm;display:block}.label b{font-family:Arial,sans-serif;font-size:8pt;letter-spacing:1px}@media screen{body{background:#eee;padding:12px}.sheet{background:white;padding:7mm;width:210mm;min-height:297mm;margin:auto;box-shadow:0 2px 12px #0002}.print{position:fixed;top:12px;inset-inline-end:12px;padding:9px 18px}}@media print{.print{display:none!important}.label{border-color:#ddd}}</style></head><body><button class="print" onclick="window.print()">'+(ar?'طباعة':'Print')+'</button><main class="sheet">'+cards+'</main><script>window.onload=()=>setTimeout(()=>window.print(),250);</script></body></html>';
    popup.document.open();popup.document.write(html);popup.document.close();setError("");
  }

  return <section>
    <div className="module-toolbar">
      <div><h2>{t.title}</h2><p>{t.subtitle}</p></div>
      <div className="catalog-actions">
        <div className="user-search">
          <Search size={16}/>
          <input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/><button type="button" className="catalog-button icon-only-action" style={{marginInlineStart:6}} onClick={()=>setSearchCameraOpen(true)} title={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"} aria-label={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"}><Camera size={16}/></button>
        </div>
        {canWrite&&<ExcelImportButton language={language} disabled={importing} onRows={prepareProductImport}/>}
        <button type="button" className="catalog-button export-excel-button" onClick={()=>downloadExcelFile("Products",[t.sku,t.name,t.kind,t.unit,t.barcode,t.reorder,ar?"الرصيد الحالي":"Current Balance",t.active],sorted.map(p=>[shortDocumentNumber(p.sku),ar?p.name_ar:(p.name_en||p.name_ar),kindLabel(p.product_kind),units.find(u=>u.code===p.base_unit)?.[ar?"name_ar":"name_en"]||p.base_unit,p.barcode||"",Number(p.reorder_level||0),p.product_kind==="service"?0:Number(productBalances[p.id]||0),p.is_active?t.activeLabel:t.inactiveLabel]))}>{ar?"تصدير Excel":"Export Excel"}</button>
        {canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.add}</button>}
      </div>
    </div>
    <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/>
    <div className="catalog-summary">
      <article><span>{ar?"أصناف مطابقة للفلتر":"Items matching filters"}</span><strong>{productTotal}</strong></article>
      <article><span>{ar?"أصناف نشطة (الكل)":"Active Items (all)"}</span><strong>{activeProductTotal}</strong></article>
      <article><span>{ar?"متغيرات (الكل)":"Variants (all)"}</span><strong>{variantTotal}</strong></article>
    </div>
    <div className="panel catalog-table-panel">
      <div className="module-toolbar" style={{padding:"15px 18px 0",margin:"0"}}>
        <div style={{display:"flex",alignItems:"center",gap:8,color:"#7e8ba2"}}><Package size={18}/><strong style={{color:"#26334a",fontSize:14}}>{ar?"الأصناف المسجلة":"Registered Items"}</strong></div>
        <select value={filter} onChange={e=>setFilter(e.target.value)} aria-label={t.all}>
          <option value="all">{t.all}</option>{productTypes.map(type=><option key={type.code} value={type.code}>{ar?type.name_ar:(type.name_en||type.name_ar)}</option>)}
        </select>
      </div>
      <div className="table-wrap"><table><thead><tr>{visibleColumns.image!==false&&<th aria-label={ar?"صورة الصنف":"Item image"}/>}{(["sku","name","kind","unit","barcode","reorder","balance","variants","unitMappings","active"] as const).filter(key=>visibleColumns[key]).map(key=><th key={key}><button type="button" className={`table-sort-button${sortKey===key?" active":""}`} onClick={()=>toggleSort(key)} aria-label={`${labels[key]}: ${sortKey===key?(sortDirection==="asc"?"ascending":"descending"):"sort"}`}>{labels[key]}</button></th>)}{visibleColumns.actions&&<th>{t.actions}</th>}</tr></thead>
        <tbody>{visibleProducts.map(p=><tr key={p.id} title={t.movement} style={{cursor:"pointer"}} onClick={e=>{if((e.target as HTMLElement).closest("button,a,input,select,textarea,label,[role='button']"))return;setMovementProduct(p);}}>
          <td>{visibleColumns.image!==false&&productImages[p.id]&&<ProductImageButton label={`${ar?"عرض صورة":"View image of"} ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onOpen={()=>setImageViewer({url:productImages[p.id],title:ar?p.name_ar:(p.name_en||p.name_ar),mime:"image/jpeg"})}/>}</td>
          {visibleColumns.sku&&<td className="document-number">{shortDocumentNumber(p.sku)}</td>}
          {visibleColumns.name&&<td className="product-name-cell">{canWrite?<button type="button" className="product-name-link" title={t.edit} aria-label={`${t.edit}: ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onClick={e=>{e.stopPropagation();openEdit(p);}}><strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong></button>:<strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong>}<small>{ar?(p.name_en||""):p.name_ar}</small></td>}
          {visibleColumns.kind&&<td><span className="type-chip" title={`${t.canManufacture}: ${p.can_manufacture===null||p.can_manufacture===undefined?t.unclassified:p.can_manufacture?t.yesOpt:t.noOpt} · ${t.canPurchaseReady}: ${p.can_purchase_ready===null||p.can_purchase_ready===undefined?t.unclassified:p.can_purchase_ready?t.yesOpt:t.noOpt}`}>{kindLabel(p.product_kind)}</span></td>}
          {visibleColumns.unit&&<td>{units.find(u=>u.code===p.base_unit)?.[ar?"name_ar":"name_en"] ?? p.base_unit}</td>}
          {visibleColumns.barcode&&<td>{p.barcode||"—"}</td>}{visibleColumns.reorder&&<td className={((Number(p.reorder_level))<0?"negative-value":"")}>{Number(p.reorder_level).toLocaleString("en-US")}</td>}{visibleColumns.balance&&<td className={((Number(productBalances[p.id]||0))<0?"negative-value":"")}>{p.product_kind==="service"?"—":<button type="button" className="balance-value-link" title={t.movementReport} aria-label={`${t.movementReport}: ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onClick={e=>{e.stopPropagation();setMovementProduct(p);}}>{Number(productBalances[p.id]||0).toLocaleString("en-US",{maximumFractionDigits:3})}</button>}</td>}
          {visibleColumns.variants&&<td>{p.product_kind==="finished_good"?<button className="catalog-button" onClick={()=>{setSelected(p);setVariantDraft({size:"",color:""});setError("");}} title={p.variant_count?`${p.variant_count} ${t.variantCount}`:t.variants} aria-label={p.variant_count?`${p.variant_count} ${t.variantCount}`:t.variants}><Layers size={15}/>{p.variant_count?`${p.variant_count} ${t.variantCount}`:t.variants}</button>:p.variant_count?<button className="catalog-button" onClick={()=>setSelected(p)} title={`${p.variant_count} ${t.variantCount}`} aria-label={`${p.variant_count} ${t.variantCount}`}><Layers size={15}/>{`${p.variant_count} ${t.variantCount}`}</button>:"—"}</td>}
          {visibleColumns.unitMappings&&<td><button className="catalog-button" onClick={()=>void openUnitMappings(p)} title={t.unitMappings} aria-label={t.unitMappings}><ArrowLeftRight size={15}/>{t.unitMappings}</button></td>}
          {visibleColumns.active&&<td><span className={`stock-pill ${p.is_active?"":"low"}`}>{p.is_active?t.activeLabel:t.inactiveLabel}</span></td>}{visibleColumns.actions&&<td><div className="catalog-actions"><button type="button" className="catalog-button primary" style={{overflowWrap:"normal"}} onClick={e=>{e.stopPropagation();printLabels(p);}} title={t.printLabels} aria-label={t.printLabels}><Printer size={15}/>{t.printLabels}</button>{canWrite&&<><button className="catalog-button" style={{overflowWrap:"normal"}} disabled={busy} onClick={()=>openEdit(p)} title={t.edit} aria-label={t.edit}><Pencil size={15}/>{t.edit}</button><button className="catalog-button" style={{overflowWrap:"normal"}} disabled={busy} onClick={()=>void toggleActive(p)} title={p.is_active?t.deactivate:t.activate} aria-label={p.is_active?t.deactivate:t.activate}><Power size={15}/>{p.is_active?t.deactivate:t.activate}</button></>}</div></td>}
        </tr>)}</tbody><tfoot><tr>{visibleColumns.image!==false&&<th/>}{visibleColumns.sku&&<th>{ar?"الإجمالي":"Total"}: {sorted.length}</th>}{visibleColumns.name&&<th/>}{visibleColumns.kind&&<th/>}{visibleColumns.unit&&<th/>}{visibleColumns.barcode&&<th/>}{visibleColumns.reorder&&<th>—</th>}{visibleColumns.balance&&<th/>}{visibleColumns.variants&&<th/>}{visibleColumns.unitMappings&&<th/>}{visibleColumns.active&&<th/>}{visibleColumns.actions&&<th/>}</tr></tfoot></table>{visibleProducts.length<sorted.length&&<div className="load-more"><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleProducts.length} / {sorted.length})</button></div>}<div style={{display:"flex",justifyContent:"flex-end",padding:"8px"}}><button type="button" className="catalog-button" onClick={()=>setShowColumnPicker(v=>!v)}>{ar?"اختيار الأعمدة":"Choose columns"}</button></div>{showColumnPicker&&<div style={{display:"flex",flexWrap:"wrap",gap:12,padding:"8px 12px"}}>{Object.entries(labels).map(([key,label])=><label key={key} style={{display:"inline-flex",alignItems:"center",gap:5}}><input type="checkbox" checked={!!visibleColumns[key]} onChange={e=>setVisibleColumns(v=>({...v,[key]:e.target.checked}))}/>{label}</label>)}</div>}
      {hasMoreProducts&&<div className="table-pagination"><span>{ar?`تم تحميل ${products.length} من ${productTotal} صنف`:`Loaded ${products.length} of ${productTotal} items`}</span><button type="button" className="catalog-button" onClick={loadMoreProducts} disabled={loadingMore}>{loadingMore?(ar?"جارٍ التحميل...":"Loading..."):(ar?"تحميل المزيد":"Load more")}</button></div>}
      {loading&&<div className="empty-state">{t.loading}</div>}
      {!loading&&filtered.length===0&&<div className="empty-state"><AlertTriangle size={19}/><div>{t.empty}</div></div>}
      </div>
    </div>
    {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}
    {error&&<div className="auth-message error" role="alert">{error}</div>}
    {unitProduct&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setUnitProduct(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2>{t.unitMappings}</h2><p>{ar?unitProduct.name_ar:unitProduct.name_en||unitProduct.name_ar} · {shortDocumentNumber(unitProduct.sku)} · {ar?"الوحدة الأساسية":"Base unit"}: {unitProduct.base_unit}</p></div><button className="catalog-button icon-only-action" onClick={()=>setUnitProduct(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      {productUnits.length?<div className="table-wrap"><table><thead><tr><th>{t.unit}</th><th>{t.conversion}</th><th>{t.purchaseUnit}</th><th>{t.salesUnit}</th><th>{t.actions}</th></tr></thead><tbody>{productUnits.map(row=><tr key={row.id}><td>{units.find(unit=>unit.code===row.unit_code)?.[ar?"name_ar":"name_en"]||row.unit_code} ({row.unit_code})</td><td><input type="number" min="0.000001" step="0.000001" value={row.conversion_to_base} onChange={e=>setProductUnits(rows=>rows.map(x=>x.id===row.id?{...x,conversion_to_base:Number(e.target.value)}:x))}/></td><td><input type="checkbox" checked={row.is_purchase_unit} onChange={e=>setProductUnits(rows=>rows.map(x=>x.id===row.id?{...x,is_purchase_unit:e.target.checked}:x))}/></td><td><input type="checkbox" checked={row.is_sales_unit} onChange={e=>setProductUnits(rows=>rows.map(x=>x.id===row.id?{...x,is_sales_unit:e.target.checked}:x))}/></td><td><button className="catalog-button primary" disabled={unitSaving||!canWrite||Number(row.conversion_to_base)<=0} onClick={()=>void saveUnitMapping(row)} title={t.saveUnit} aria-label={t.saveUnit}><Save size={15}/>{t.saveUnit}</button></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {productUnits.length}</th><th/><th/><th/><th/></tr></tfoot></table></div>:<div className="empty-state">{t.noMappings}</div>}
      {canWrite&&<form onSubmit={addUnitMapping}><div className="catalog-form"><label>{t.unit}<PlaceholderSelect value={unitDraft.unit_code} required hint={ar?"اختر الوحدة":"Select unit"} label={t.unit} onChange={e=>setUnitDraft(v=>({...v,unit_code:e.target.value}))}>{units.filter(unit=>unit.code!==unitProduct.base_unit&&!productUnits.some(row=>row.unit_code===unit.code)).map(unit=><option key={unit.code} value={unit.code}>{ar?unit.name_ar:(unit.name_en||unit.name_ar)}</option>)}</PlaceholderSelect></label><label>{t.conversion}<input type="number" min="0.000001" step="0.000001" value={unitDraft.conversion} onChange={e=>setUnitDraft(v=>({...v,conversion:e.target.value}))} required/></label><label><span>{t.purchaseUnit}</span><input type="checkbox" checked={unitDraft.purchase} onChange={e=>setUnitDraft(v=>({...v,purchase:e.target.checked}))}/></label><label><span>{t.salesUnit}</span><input type="checkbox" checked={unitDraft.sales} onChange={e=>setUnitDraft(v=>({...v,sales:e.target.checked}))}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setUnitProduct(null)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={unitSaving||!unitDraft.unit_code}>{unitSaving?"…":t.addUnit}</button></div></form>}
      {!canWrite&&<div className="catalog-form-actions"><button className="catalog-button" onClick={()=>setUnitProduct(null)}>{t.cancel}</button></div>}
    </div></div>}
    {selected&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null);}}><div className="catalog-modal" role="dialog" aria-modal="true">
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.variants}</h2><p>{ar?selected.name_ar:selected.name_en||selected.name_ar} · {shortDocumentNumber(selected.sku)}</p></div><button className="catalog-button icon-only-action" onClick={()=>setSelected(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      {selected.variants.length?<div className="table-wrap"><table><thead><tr><th>{t.size}</th><th>{t.color}</th></tr></thead><tbody>{selected.variants.map(v=><tr key={v.id}><td>{v.size_code||"—"}</td><td>{v.color_code||"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selected.variants.length}</th><th/></tr></tfoot></table></div>:<div className="empty-state">{t.noVariants}</div>}{canWrite&&<form onSubmit={addVariant}><div className="catalog-form"><label>{t.size}<input value={variantDraft.size} onChange={e=>setVariantDraft(v=>({...v,size:e.target.value}))} required/></label><label>{t.color}<input value={variantDraft.color} onChange={e=>setVariantDraft(v=>({...v,color:e.target.value}))} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setSelected(null)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={variantSaving}>{variantSaving?"…":t.addVariant}</button></div></form>}{!canWrite&&<div className="catalog-form-actions"><button className="catalog-button" onClick={()=>setSelected(null)}>{t.cancel}</button></div>}
    </div></div>}
    {showForm&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowForm(false);}}><div className="catalog-modal product-editor-modal wide" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2 id="product-modal-title">{editingId?t.edit:t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button icon-only-action" onClick={()=>setShowForm(false)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      <form onSubmit={submit}><div className="catalog-form">
        {editingId?<label>{t.sku}<input autoFocus dir="ltr" value={draft.sku} onChange={e=>setDraft({...draft,sku:e.target.value})}/></label>:<><label>{t.warehouse}<PlaceholderSelect value={draft.warehouseId} required hint={ar?"اختر المخزن":"Select warehouse"} label={t.warehouse} onChange={e=>setDraft({...draft,warehouseId:e.target.value})}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></label><div className="full"><small className="operation-subtitle">{t.autoSku}</small></div></>}
        <label>{t.kind}<select value={draft.kind} onChange={e=>{const kind=e.target.value as ProductKind;setDraft({...draft,kind});if(kind!=="finished_good"&&kind!=="purchased_good"){setPendingImage(null);setPendingImageUrl("");}}}>{productTypes.map(type=><option key={type.code} value={type.code}>{ar?type.name_ar:(type.name_en||type.name_ar)}</option>)}</select></label>
        <label>{t.canManufacture}<select value={draft.canManufacture} onChange={e=>setDraft({...draft,canManufacture:e.target.value})}><option value="">{t.unclassified}</option><option value="true">{t.yesOpt}</option><option value="false">{t.noOpt}</option></select></label>
        <label>{t.canPurchaseReady}<select value={draft.canPurchaseReady} onChange={e=>setDraft({...draft,canPurchaseReady:e.target.value})}><option value="">{t.unclassified}</option><option value="true">{t.yesOpt}</option><option value="false">{t.noOpt}</option></select></label>
        <label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label>
        <label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
        <label>{t.unit}<PlaceholderSelect value={draft.unit} hint={ar?"اختر الوحدة":"Select unit"} label={t.unit} onChange={e=>setDraft({...draft,unit:e.target.value})}>{units.map(u=><option key={u.code} value={u.code}>{ar?u.name_ar:(u.name_en||u.name_ar)}</option>)}</PlaceholderSelect></label>
        <label>{t.reorder}<input type="number" min="0" step="0.0001" value={draft.reorder} onChange={e=>setDraft({...draft,reorder:e.target.value})}/></label>
        <div className="full product-barcode-row">
          <label className="product-barcode-field">{t.barcode}<span className="product-barcode-input-row"><input dir="ltr" value={draft.barcode} onChange={e=>setDraft({...draft,barcode:e.target.value})}/><button type="button" className="catalog-button" onClick={()=>setBarcodeScannerOpen(true)} title={ar?"مسح الباركود بكاميرا الموبايل":"Scan barcode with phone camera"} aria-label={ar?"مسح الباركود بكاميرا الموبايل":"Scan barcode with phone camera"}><Camera size={15}/>{ar?"مسح":"Scan"}</button></span></label>
          {(draft.kind==="finished_good"||draft.kind==="purchased_good")&&<div className="product-image-field product-image-inline"><span>{ar?"صورة الصنف":"Item image"}</span>{(pendingImageUrl||editingImageUrl)&&<><img src={pendingImageUrl||editingImageUrl} alt={ar?"صورة الصنف":"Item image"}/>{!imageDeleteConfirm&&<button type="button" className="catalog-button icon-only-action product-image-delete" aria-label={ar?"حذف الصورة":"Delete image"} title={ar?"حذف الصورة":"Delete image"} onClick={()=>setImageDeleteConfirm(true)}><Trash2 size={15}/></button>}{imageDeleteConfirm&&<><button type="button" className="catalog-button" onClick={()=>void deleteCurrentImage()}>{ar?"تأكيد حذف الصورة":"Confirm image deletion"}</button><button type="button" className="catalog-button" onClick={()=>setImageDeleteConfirm(false)}>{ar?"إلغاء":"Cancel"}</button></>}</>}<label className="catalog-button product-image-check"><input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e=>{const file=e.target.files?.[0]||null;setPendingImage(file);setPendingImageUrl(file?URL.createObjectURL(file):"");setImageDeleteConfirm(false);}}/><span>{pendingImage?(ar?"تغيير الصورة المختارة":"Change selected image"):(editingImage?(ar?"استبدال الصورة الحالية":"Replace current image"):(ar?"رفع صورة الصنف":"Upload item image"))}</span></label><label className="catalog-button product-image-check"><input type="file" accept="image/*" capture hidden onChange={e=>{const file=e.target.files?.[0]||null;setPendingImage(file);setPendingImageUrl(file?URL.createObjectURL(file):"");setImageDeleteConfirm(false);}}/><Camera size={15}/><span>{ar?"تصوير بالكاميرا":"Take a photo"}</span></label>{pendingImage&&<button type="button" className="catalog-button" onClick={()=>{setPendingImage(null);setPendingImageUrl("");}}>{ar?"إلغاء الاختيار":"Clear selection"}</button>}<small className="operation-subtitle">{ar?"إن وُجدت صورة للصنف ستظهر أيقونة صورة صغيرة بجانبه في الجدول والفواتير، والضغط عليها يعرض الصورة بحجم مناسب.":"If the item has an image, a small image icon appears beside it in the table and invoices; clicking it shows the image at a proper size."}</small></div>}
        </div>
        {!editingId&&draft.kind==="finished_good"&&<><label>{t.sizes}<input value={draft.sizes} onChange={e=>setDraft({...draft,sizes:e.target.value})}/></label><label>{t.colors}<input value={draft.colors} onChange={e=>setDraft({...draft,colors:e.target.value})}/></label></>}
      </div>
      {!editingId&&draft.kind==="finished_good"&&<p style={{fontSize:11,color:"#8792a5"}}>{t.variantsHint}</p>}
      {!units.length&&<p className="field-error">{t.noUnits}</p>}
      {error&&<div className="field-error">{error}</div>}
      <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShowForm(false)}>{t.cancel}</button><button type="submit" disabled={busy||!units.length||(!editingId&&!warehouses.length)} className="catalog-button primary"><Plus size={15}/>{busy?"…":editingId?t.update:t.create}</button></div>
      </form>
    </div></div>}
    {movementProduct&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setMovementProduct(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.movementReport}</h2><p>{ar?movementProduct.name_ar:movementProduct.name_en||movementProduct.name_ar} · {shortDocumentNumber(movementProduct.sku)}</p></div><button className="catalog-button icon-only-action" onClick={()=>setMovementProduct(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{movementLoading?<div className="empty-state">{t.loading}</div>:productMovements.length===0?<div className="empty-state">{t.noMovements}</div>:<div className="table-wrap"><table><thead><tr><th>{ar?"التاريخ":"Date"}</th><th>{ar?"النوع":"Type"}</th><th>{t.warehouse}</th><th>{ar?"وارد":"Inbound"}</th><th>{ar?"منصرف":"Outbound"}</th><th>{t.unit}</th><th>{t.runningBalance}</th><th>{t.sourceDocument}</th></tr></thead><tbody>{[...movementProductRows].reverse().map((m:any)=><tr key={m.id}><td>{formatDate(m.movement_date)}</td><td>{movementTypeLabel(m.movement_type,ar)}</td><td>{warehouses.find(w=>w.id===m.warehouse_id)?.[ar?"name_ar":"name_en"]||"—"}</td><td className={((Number(m.quantity_in||0))<0?"negative-value":"")}>{fmtQty(m.quantity_in)}</td><td className={((Number(m.quantity_out||0))<0?"negative-value":"")}>{fmtQty(m.quantity_out)}</td><td>{m.unit_code||"—"}</td><td className={((Number(m.running||0))<0?"negative-value":"")}>{fmtQty(m.running)}</td><td>{m.sourceLabel||"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {movementProductRows.length}</th><th/><th/><th>{fmtQty(movementProductRows.reduce((s:number,m:any)=>s+Number(m.quantity_in||0),0))}</th><th>{fmtQty(movementProductRows.reduce((s:number,m:any)=>s+Number(m.quantity_out||0),0))}</th><th/><th>{movementProductRows.length?fmtQty(movementProductRows[movementProductRows.length-1].running):"—"}</th><th/></tr></tfoot></table>{movementProductRows.length>0&&<div style={{paddingTop:8,fontWeight:600}}>{ar?"إجمالي وارد / إجمالي منصرف: ":"Total Inbound / Outbound: "}{Number(movementProductTotals.incoming||0).toLocaleString("en-US")} / {Number(movementProductTotals.outgoing||0).toLocaleString("en-US")}</div>}</div>}</div></div>}
    {importPreview&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!importing)setImportPreview(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{ar?"معاينة استيراد الأصناف من Excel":"Import Items from Excel Preview"}</h2><p>{importPreview.fileName} · {importPreview.rows.length} {ar?"صف":"row(s)"} · {importPreview.rows.filter(r=>r.error).length} {ar?"غير صالح":"invalid"}</p></div><button className="catalog-button icon-only-action" onClick={()=>setImportPreview(null)} disabled={importing} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      <label>{t.warehouse}<PlaceholderSelect value={importWarehouseId} required hint={ar?"اختر المخزن":"Select warehouse"} label={t.warehouse} onChange={e=>setImportWarehouseId(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></label>
      <div className="table-wrap" style={{marginTop:12}}><table><thead><tr><th>{t.nameAr}</th><th>{t.kind}</th><th>{t.unit}</th><th>{t.barcode}</th><th>{ar?"الحالة":"Status"}</th></tr></thead><tbody>{importPreview.rows.slice(0,20).map((r,i)=><tr key={i}><td>{r.nameAr||"—"}</td><td>{kindLabel(r.kind)}</td><td>{r.unit||"—"}</td><td>{r.barcode||"—"}</td><td>{r.error?<span className="negative-value">{r.error}</span>:"✓"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {importPreview.rows.length}</th><th/><th/><th/><th/></tr></tfoot></table></div>
      {importPreview.rows.length>20&&<p className="caption">{ar?`يُعرض أول 20 صفاً فقط.`:`Showing first 20 rows only.`}</p>}
      <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setImportPreview(null)} disabled={importing}>{t.cancel}</button><button type="button" className="catalog-button primary" onClick={()=>void confirmProductImport()} disabled={importing||!importWarehouseId||importPreview.rows.every(r=>r.error)}>{importing?"…":ar?"تأكيد الاستيراد":"Confirm Import"}</button></div>
    </div></div>}
    {imageViewer&&<AttachmentViewer target={imageViewer} language={language} onClose={()=>setImageViewer(null)}/>}
    {searchCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setSearchCameraOpen(false);setQuery(code);}} onClose={()=>setSearchCameraOpen(false)}/>}
    {barcodeScannerOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setBarcodeScannerOpen(false);setDraft(v=>({...v,barcode:code}));}} onClose={()=>setBarcodeScannerOpen(false)}/>}
  </section>;
}