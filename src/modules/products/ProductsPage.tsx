import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { shortDocumentNumber, formatDate, currencyLabel } from "../../lib/format";
import { fmtQty } from "../../lib/money";
import { AlertTriangle, Camera, Package, Palette, Plus, Search, X, Pencil, Power, ArrowLeftRight, Printer, Layers, Save, Trash2 } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import DateRangeFilter from "../../components/DateRangeFilter";
import ProductExcelImport from "./ProductExcelImport";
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
import ColorIssuePolicyEditor from "../../components/ColorIssuePolicyEditor";
import { colorLabel, colorUnlinkBlockedMessage, ensureProductColorVariant, linkProductColor, loadColors, setProductColors, unlinkProductColor, type ColorRow } from "../../lib/colors";
import ColorSelect from "../../components/ColorSelect";
import ColorCatalogDialog from "../../components/ColorCatalogDialog";
import ColorPickerDialog from "../../components/ColorPickerDialog";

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
    sku:"كود الصنف", warehouse:"المخزن الأساسي", autoSku:"سيتم توليد كود الصنف تلقائياً من كود الفرع والمخزن عند الحفظ.",autoSkuLocked:"كود الصنف يُنشأ تلقائياً ولا يمكن تعديله.", name:"اسم الصنف", kind:"النوع", unit:"الوحدة الأساسية", barcode:"الباركود",
    reorder:"حد إعادة الطلب", canManufacture:"قابل للتصنيع", canPurchaseReady:"قابل للشراء جاهزاً", unclassified:"غير مصنّف", yesOpt:"نعم", noOpt:"لا", variants:"المقاسات والألوان", unitMappings:"وحدات التحويل", conversion:"معامل التحويل إلى الوحدة الأساسية",purchaseUnit:"وحدة شراء",salesUnit:"وحدة بيع",addUnit:"إضافة وحدة",saveUnit:"حفظ التحويل",noMappings:"لا توجد وحدات تحويل إضافية.", purchasePrice:"سعر الشراء", totalCost:"إجمالي التكلفة", unitMappingsHint:"أضف وحدة فرعية وحدد معامل التحويل إلى الوحدة الأساسية.", total:"إجمالي الأصناف", active:"أصناف نشطة",
    create:"حفظ الصنف", cancel:"إلغاء", nameAr:"الاسم بالعربية", nameEn:"الاسم بالإنجليزية", basicDetails:"البيانات الأساسية", imageSection:"صورة الصنف",
    itemColours:"ألوان الصنف", colourMgmtHint:"ألوان الصنف تبقى مرتبطة بالصنف الواحد. إزالة لون تُخفيه من الاختيارات الجديدة مع حفظ حركاته القديمة، ولا تُحذف من دليل الألوان أبداً.", removeColour:"إزالة", relinkColour:"إرجاع اللون", colourHistory:"مخفي (له حركات سابقة)", colourUnlinked:"تم فصل اللون عن الصنف.", colourRelinked:"تم ربط اللون بالصنف من جديد.", linkColour:"ربط لون بالصنف", colourInUse:"لا يمكن إزالة اللون الآن.", chooseColourToLink:"اختر لوناً غير مرتبط بعد.",
    sizes:"المقاسات (افصل بفاصلة)", colors:"الألوان (افصل بفاصلة)", variantCount:"متغير",size:"المقاس",color:"اللون",addVariant:"إضافة متغير",saveBarcode:"حفظ الباركود",movement:"حركة الصنف",movements:"الحركات",movementReport:"تقرير حركة الصنف",runningBalance:"الرصيد التراكمي",sourceDocument:"المستند المصدر",noMovements:"لا توجد حركات لهذا الصنف.",
    noVariants:"لا توجد متغيرات", required:"أدخل كود الصنف والاسم العربي والوحدة.",
    duplicate:"كود الصنف مستخدم بالفعل.", saved:"تم حفظ الصنف في قاعدة البيانات.",
    empty:"لا توجد أصناف مطابقة.", loading:"جارٍ تحميل الأصناف...",
    loadError:"تعذر تحميل الأصناف. تحقق من صلاحيات الحساب والاتصال.",
    config:"إعدادات الاتصال بقاعدة البيانات غير مكتملة.",
    activeLabel:"نشط", inactiveLabel:"موقوف", noUnits:"لا توجد وحدات قياس نشطة. أضف الوحدات أولاً من الإعدادات.",
    notCalculated:"يُحسب بعد تفعيل حركات المخزون", variantsHint:"لإنشاء المقاسات والألوان، اكتب القيم وافصل بينها بفواصل.", printLabels:"طباعة باركود", barcodeMissing:"لا يوجد باركود لهذا الصنف. أضف باركود الصنف أولاً.", barcodePrintError:"تعذر فتح نافذة الطباعة. حاول مرة أخرى أو اسمح بالطباعة في المتصفح."
  },
  en: {
    title:"Item Catalog", subtitle:"Manage raw materials, accessories, manufactured and purchased goods",
    add:"Add Item", edit:"Edit Item", actions:"Actions", deactivate:"Deactivate", activate:"Activate", update:"Save Changes", search:"Search code, name or barcode...", all:"All types",
    raw:"Raw material", accessory:"Accessory", finished:"Manufactured", purchased:"Purchased good",
    sku:"Item Code", warehouse:"Default Warehouse", autoSku:"The item code is generated automatically from the branch and warehouse codes when saved.",autoSkuLocked:"The item code is generated automatically and cannot be edited.", name:"Item Name", kind:"Type", unit:"Base Unit", barcode:"Barcode",
    reorder:"Reorder Level", canManufacture:"Can be manufactured", canPurchaseReady:"Can be purchased ready", unclassified:"Unclassified", yesOpt:"Yes", noOpt:"No", variants:"Size / Color Variants", unitMappings:"Unit Conversions", conversion:"Conversion to base unit",purchaseUnit:"Purchase unit",salesUnit:"Sales unit",addUnit:"Add Unit",saveUnit:"Save Conversion",noMappings:"No additional units configured.", purchasePrice:"Purchase price", totalCost:"Total cost", unitMappingsHint:"Add a secondary unit and set its conversion factor to the base unit.", total:"Total Items", active:"Active Items",
    create:"Save Item", cancel:"Cancel", nameAr:"Arabic Name", nameEn:"English Name", basicDetails:"Basic details", imageSection:"Item image",
    itemColours:"Item colours", colourMgmtHint:"Item colours stay attached to the one item. Removing a colour hides it from new selections and keeps its old movements; the catalogue colour is never deleted.", removeColour:"Remove", relinkColour:"Link back", colourHistory:"Hidden (has history)", colourUnlinked:"Colour unlinked from the item.", colourRelinked:"Colour linked to the item again.", linkColour:"Link a colour", colourInUse:"The colour cannot be removed now.", chooseColourToLink:"Choose a colour that is not linked yet.",
    sizes:"Sizes (comma separated)", colors:"Colors (comma separated)", variantCount:"variant(s)",size:"Size",color:"Color",addVariant:"Add Variant",saveBarcode:"Save Barcode",movement:"Item Movement",movements:"Movements",movementReport:"Item Movement Report",runningBalance:"Running Balance",sourceDocument:"Source Document",noMovements:"No movements for this item.",
    noVariants:"No variants", required:"Enter item code, Arabic name and base unit.",
    duplicate:"Item code already exists.", saved:"Item saved to the database.",
    empty:"No items match your search.", loading:"Loading items...",
    loadError:"Could not load items. Check account permissions and connection.",
    config:"Database connection is not configured.",
    activeLabel:"Active", inactiveLabel:"Inactive", noUnits:"No active units. Add units in settings first.",
    notCalculated:"Calculated after inventory movements are enabled", variantsHint:"Enter sizes and colors separated by commas.", printLabels:"Print barcode", barcodeMissing:"No barcode exists for this item. Add the item barcode first.", barcodePrintError:"Could not open the print view. Try again or allow printing in your browser."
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
 const [productCosts,setProductCosts]=useState<Record<string,{unitCost:number;totalCost:number}>>({});
 const [baseCurrency,setBaseCurrency]=useState("EGP");
  const [warehouses,setWarehouses]=useState<WarehouseOption[]>([]);
  const [query, setQuery] = useState("");
  const [dateRange,setDateRange]=useState({from:"",to:""});
  const [filter, setFilter] = useState("all");
  const [sortKey,setSortKey]=useState("balance");
  const [sortDirection,setSortDirection]=useState<"asc"|"desc">("desc");
  const [visibleColumns,setVisibleColumns]=useState<Record<string,boolean>>({image:true,sku:true,name:true,kind:true,unit:true,barcode:true,reorder:true,balance:true,purchasePrice:true,totalCost:true,variants:true,unitMappings:true,active:true,actions:true});
  const [showColumnPicker,setShowColumnPicker]=useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<ProductView | null>(null);
  const [movementProduct,setMovementProduct]=useState<ProductView | null>(null);
  const [productMovements,setProductMovements]=useState<any[]>([]);
  const [movementLoading,setMovementLoading]=useState(false);
  const [variantDraft,setVariantDraft]=useState({size:"",colorId:""});
  const [colors,setColors]=useState<ColorRow[]>([]);
  const [colorCatalogOpen,setColorCatalogOpen]=useState(false);
  const [draftColorIds,setDraftColorIds]=useState<string[]>([]);
  const [draftTracksColors,setDraftTracksColors]=useState(false);
  const [paletteOpen,setPaletteOpen]=useState(false);
  const [variantSaving,setVariantSaving]=useState(false);
  const [colourBusy,setColourBusy]=useState("");
  const [colourMessage,setColourMessage]=useState("");
  const [linkColorId,setLinkColorId]=useState("");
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
      const orgResult=await client.from("organizations").select("base_currency").eq("id",scope.organizationId).single();
      if(!orgResult.error)setBaseCurrency(orgResult.data?.base_currency||"EGP");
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
          fetchAllRows<UnitRow>(client.from("units_of_measure").select("code,name_ar,name_en,decimal_places,is_active").eq("is_active",true).order("code")),
          fetchAllRows<WarehouseOption>(client.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")),
          fetchAllRows<ProductTypeOption>((client as any).from("product_types").select("code,name_ar,name_en,is_active").eq("organization_id",scope.organizationId).eq("is_active",true).order("code")),
          client.from("products").select("id",{count:"exact",head:true}).eq("is_active",true),
          client.from("product_variants").select("id",{count:"exact",head:true})
        ]);
        for (const result of [p,u,w,pt,activeCount,variantCount]) if(result.error) throw result.error;
        const productRows=(p.data||[]) as Array<ProductRow & {variant_count:number}>;
        const productIds=productRows.map(item=>item.id);
        const [variants,balanceRows,costRows]=await Promise.all([
          productIds.length
            ? fetchRowsInChunks<VariantRow>((chunk)=>client.from("product_variants").select("id,product_id,size_code,color_code,color_id,barcode,attributes,is_active").in("product_id",chunk),productIds)
            : {data:[],error:null},
          productIds.length?(client as any).rpc("product_branch_balances",{p_branch_id:scope.branchId,p_product_ids:productIds}):{data:[],error:null},
          productIds.length?fetchRowsInChunks<any>((chunk)=>(client as any).from("inventory_valuation").select("product_id,quantity_on_hand,average_unit_cost,inventory_value").eq("branch_id",scope.branchId).in("product_id",chunk),productIds):{data:[],error:null}
        ]);
        if(variants.error)throw variants.error;
        if(balanceRows.error)throw balanceRows.error;
        if(costRows.error)throw costRows.error;
        const balances:Record<string,number>={};
        for(const row of balanceRows.data||[])balances[row.product_id]=(balances[row.product_id]||0)+Number(row.quantity_on_hand||0);
        const costBuckets:Record<string,{qty:number;value:number}>={};
        for(const row of costRows.data||[]){const bucket=costBuckets[row.product_id]||{qty:0,value:0};bucket.qty+=Number(row.quantity_on_hand||0);bucket.value+=Number(row.inventory_value||0);costBuckets[row.product_id]=bucket;}
        const costs:Record<string,{unitCost:number;totalCost:number}>={};
        for(const [id,bucket] of Object.entries(costBuckets))costs[id]={unitCost:bucket.qty>0?bucket.value/bucket.qty:0,totalCost:bucket.value};
        const variantsByProduct=new Map<string,VariantRow[]>();
        for(const variant of variants.data||[]){
          const rows=variantsByProduct.get(variant.product_id)||[];
          rows.push(variant);variantsByProduct.set(variant.product_id,rows);
        }
        return {
          products:productRows.map(item=>({...item,variants:variantsByProduct.get(item.id)||[]})),
          productTotal:p.count||0,activeProductTotal:activeCount.count||0,variantTotal:variantCount.count||0,
          units:u.data||[],productTypes:pt.data||[],warehouses:w.data||[],balances,costs
        };
      },{force,ttlMs:5*60*1000});
      setProducts(snapshot.products);
      setProductTotal(snapshot.productTotal);setActiveProductTotal(snapshot.activeProductTotal);setVariantTotal(snapshot.variantTotal);
      setProductOffset(snapshot.products.length);setHasMoreProducts(snapshot.productTotal>snapshot.products.length);
      setUnits(snapshot.units);setProductTypes(snapshot.productTypes);setWarehouses(snapshot.warehouses);setProductBalances(snapshot.balances||{});setProductCosts(snapshot.costs||{});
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
      const variantPage=ids.length?await fetchRowsInChunks<VariantRow>((chunk)=>(supabase as any).from("product_variants").select("id,product_id,size_code,color_code,color_id,barcode,attributes,is_active").in("product_id",chunk),ids):{data:[],error:null};
      if(variantPage.error)throw variantPage.error;
      const moreBalances:Record<string,number>={};
      const moreCosts:Record<string,{unitCost:number;totalCost:number}>={};
      if(ids.length){const scope=await getErpScope();const [balancePage,costPage]=await Promise.all([(supabase as any).rpc("product_branch_balances",{p_branch_id:scope.branchId,p_product_ids:ids}),fetchRowsInChunks<any>((chunk)=>(supabase as any).from("inventory_valuation").select("product_id,quantity_on_hand,average_unit_cost,inventory_value").eq("branch_id",scope.branchId).in("product_id",chunk),ids)]);if(balancePage.error)throw balancePage.error;if(costPage.error)throw costPage.error;for(const row of balancePage.data||[])moreBalances[row.product_id]=(moreBalances[row.product_id]||0)+Number(row.quantity_on_hand||0);const buckets:Record<string,{qty:number;value:number}>={};for(const row of costPage.data||[]){const bucket=buckets[row.product_id]||{qty:0,value:0};bucket.qty+=Number(row.quantity_on_hand||0);bucket.value+=Number(row.inventory_value||0);buckets[row.product_id]=bucket;}for(const [id,bucket] of Object.entries(buckets))moreCosts[id]={unitCost:bucket.qty>0?bucket.value/bucket.qty:0,totalCost:bucket.value};setProductBalances(current=>({...current,...moreBalances}));setProductCosts(current=>({...current,...moreCosts}));}
      const byProduct=new Map<string,VariantRow[]>();
      for(const variant of variantPage.data||[]){const list=byProduct.get(variant.product_id)||[];list.push(variant);byProduct.set(variant.product_id,list);}
      setProducts(current=>{const existing=new Set(current.map(row=>row.id));return [...current,...rows.filter(row=>!existing.has(row.id)).map(row=>({...row,variants:byProduct.get(row.id)||[]}))];});
      setProductOffset(from+rows.length);
      setHasMoreProducts(rows.length===productPageSize);
    }catch(loadError){setError(getDatabaseError(loadError,language));}
    finally{setLoadingMore(false);}
  }

  useErpRealtimeRefresh(() => { invalidateQueryCache("products:"); void load(true); }, ["stock_movements","warehouses","products","product_variants","units_of_measure","product_types"], isActive);

  const reloadColors=useCallback(async(force=false)=>{try{setColors(await loadColors(force));}catch{setColors([]);}},[]);
  useEffect(()=>{void reloadColors();},[reloadColors]);
  const colorById=useMemo(()=>new Map(colors.map(color=>[color.id,color])),[colors]);
  const colorByName=useMemo(()=>new Map(colors.map(color=>[color.name_ar,color])),[colors]);
  useEffect(() => { const handle=window.setTimeout(()=>{ if(isActive) void load(true); },250); return ()=>window.clearTimeout(handle); }, [query,filter,dateRange.from,dateRange.to,sortKey,sortDirection,isActive]);
  useEffect(()=>{ let alive=true; if(!products.length){setProductImages({});return;} resolveProductImageUrls(products.map(p=>p.id)).then(map=>{if(alive)setProductImages(Object.fromEntries(map));}).catch(()=>{if(alive)setProductImages({});}); return ()=>{alive=false;}; },[products]);
  useEffect(()=>()=>{ if(pendingImageUrl) URL.revokeObjectURL(pendingImageUrl); },[pendingImageUrl]);

  const filtered=products;
  const sorted=useMemo(()=>{
    if(sortKey!=="balance"&&sortKey!=="purchasePrice"&&sortKey!=="totalCost")return products;
    return [...products].sort((a,b)=>{
      const left=sortKey==="balance"?Number(productBalances[a.id]||0):sortKey==="purchasePrice"?Number(productCosts[a.id]?.unitCost||0):Number(productCosts[a.id]?.totalCost||0);
      const right=sortKey==="balance"?Number(productBalances[b.id]||0):sortKey==="purchasePrice"?Number(productCosts[b.id]?.unitCost||0):Number(productCosts[b.id]?.totalCost||0);
      const diff=left-right;return (sortDirection==="asc"?diff:-diff)||a.sku.localeCompare(b.sku);
    });
  },[products,sortKey,sortDirection,productBalances,productCosts]);
   const [shownRows,setShownRows]=useState(100);
   useEffect(()=>{setShownRows(100);},[query,filter,dateRange,sortKey,sortDirection]);
   const visibleProducts=useMemo(()=>sorted.slice(0,shownRows),[sorted,shownRows]);
  const kindLabel = (kind: string) => productTypes.find(type=>type.code===kind)?.[ar?"name_ar":"name_en"]||productTypes.find(type=>type.code===kind)?.name_ar||kind;

  const labels:Record<string,string>={image:ar?"الصورة":"Image",sku:t.sku,name:t.name,kind:t.kind,unit:t.unit,barcode:t.barcode,reorder:t.reorder,balance:ar?"الرصيد الحالي":"Current Balance",purchasePrice:t.purchasePrice,totalCost:t.totalCost,variants:t.variants,unitMappings:t.unitMappings,active:t.active,actions:t.actions};
  function toggleSort(key:string){if(sortKey!==key){setSortKey(key);setSortDirection("desc");}else if(sortDirection==="desc")setSortDirection("asc");else{setSortKey("balance");setSortDirection("desc");}}

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) { setError(t.config); return; }
    if ((!editingId&&!draft.warehouseId) || !draft.nameAr.trim() || !draft.unit) { setError(t.required); return; }
    const wantsImage = draft.kind==="finished_good"||draft.kind==="purchased_good";
    if (pendingImage && (!wantsImage || !isImageMime(pendingImage.type) || pendingImage.size<1 || pendingImage.size>20*1024*1024)) { setError(ar?"صورة الصنف يجب أن تكون ملف صورة بحجم لا يتجاوز 20 ميجابايت.":"The item image must be an image file up to 20 MB."); return; }
    const sizes = draft.sizes.split(",").map(v=>v.trim()).filter(Boolean);
    const chosenColors = draftColorIds.map(id=>colors.find(color=>color.id===id)).filter((color): color is ColorRow=>!!color);
    const variants: Json[] = draft.kind === "service"
      ? []
      : sizes.length
        ? sizes.flatMap(size=>chosenColors.length ? chosenColors.map(color=>({size_code:size,color_code:color.name_ar})) : [{size_code:size}])
        : chosenColors.map(color=>({color_code:color.name_ar}));
    setBusy(true); setError(""); setNotice("");
    let saveError: {code?:string;message:string}|null=null;
    let generatedSku="";
    let savedProductId=editingId;
    if(editingId){
      const result=await (supabase as any).from("products").update({
        name_ar:draft.nameAr.trim(),name_en:draft.nameEn.trim()||null,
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
      if (savedProductId && draft.kind !== "service") {
        try {
          if (draftTracksColors && chosenColors.length) {
            for (const color of chosenColors) {
              for (const size of (sizes.length ? sizes : [""])) await ensureProductColorVariant(savedProductId, color.id, size || null);
            }
            await setProductColors(savedProductId, chosenColors.map(color => color.id));
          } else if (draftTracksColors) {
            if (!imageError) imageError = ar ? "اختر لوناً واحداً على الأقل لتفعيل تتبع اللون." : "Choose at least one colour to turn colour tracking on.";
          } else if (editingId) {
            await setProductColors(savedProductId, [], false);
          }
          await reloadColors(true);
        } catch (caught) {
          if (!imageError) imageError = getDatabaseError(caught, language);
        }
      }
      setPendingImage(null); setPendingImageUrl(""); setPendingImageDelete(false); setEditingImage(null); setEditingImageUrl("");
      setNotice(editingId?(ar?"تم تحديث بيانات الصنف.":"Item updated."):(ar?("تم حفظ الصنف بالكود "+generatedSku):("Item saved with code "+generatedSku))); setShowForm(false);setEditingId("");
      setDraft({ sku:"", warehouseId:"", nameAr:"", nameEn:"", kind:"raw_material", unit:"", barcode:"", reorder:"0", sizes:"", colors:"", canManufacture:"", canPurchaseReady:"" });
      setDraftColorIds([]);setDraftTracksColors(false);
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
  function openCreate(){setEditingId("");setDraftColorIds([]);setDraftTracksColors(false);setDraft({sku:"",warehouseId:"",nameAr:"",nameEn:"",kind:"raw_material",unit:"",barcode:"",reorder:"0",sizes:"",colors:"",canManufacture:"",canPurchaseReady:""});setPendingImage(null);setPendingImageUrl("");setEditingImage(null);setEditingImageUrl("");setImageDeleteConfirm(false);setPendingImageDelete(false);setError("");setNotice("");setShowForm(true);}
 // Dashboard shortcut: same action as this page's own "Add item" button.
 useCreateIntent("newProduct", () => { if (!isActive) return false; if (canWrite) openCreate(); });
  function openEdit(item:ProductView){setEditingId(item.id);setDraftColorIds([...new Set(item.variants.map(v=>v.color_id).filter((id):id is string=>!!id))]);setDraftTracksColors(!!item.has_colors||item.variants.some(v=>!!v.color_id));setDraft({sku:item.sku,warehouseId:"",nameAr:item.name_ar,nameEn:item.name_en||"",kind:item.product_kind as ProductKind,unit:item.base_unit,barcode:item.barcode||"",reorder:String(item.reorder_level),sizes:"",colors:"",canManufacture:item.can_manufacture===null||item.can_manufacture===undefined?"":String(item.can_manufacture),canPurchaseReady:item.can_purchase_ready===null||item.can_purchase_ready===undefined?"":String(item.can_purchase_ready)});setPendingImage(null);setPendingImageUrl("");setEditingImage(null);setEditingImageUrl("");setImageDeleteConfirm(false);setPendingImageDelete(false);setError("");setNotice("");setShowForm(true); void (async()=>{ try{ const latest=await listLatestAttachments("product",[item.id]); const row=latest.get(item.id)||null; if(!row) return; const url=await resolveAttachmentUrl(row.storage_path); setEditingImage(row); setEditingImageUrl(url); }catch{ /* image is optional */ } })();}
  async function toggleActive(item:ProductView){if(!supabase||!canWrite)return;setBusy(true);setError("");setNotice("");const {error}=await supabase.from("products").update({is_active:!item.is_active}).eq("id",item.id);if(error)setError(getDatabaseError(error,language));else{invalidateQueryCache("products:");setNotice(ar?(item.is_active?"تم إيقاف الصنف.":"تم تفعيل الصنف."):(item.is_active?"Item deactivated.":"Item activated."));await load(true);}setBusy(false);}
  async function addVariant(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!supabase||!canWrite||!selected)return;
    const size=variantDraft.size.trim().toUpperCase();
    if(!variantDraft.colorId){setError(ar?"اختر اللون من دليل الألوان.":"Choose a colour from the catalogue.");return;}
    setVariantSaving(true);setError("");
    try{
      await ensureProductColorVariant(selected.id,variantDraft.colorId,size||null);
      const {data,error}=await (supabase as any).from("product_variants").select("id,product_id,size_code,color_code,color_id,barcode,attributes,is_active").eq("product_id",selected.id).order("size_code");
      if(error)throw error;
      invalidateQueryCache("products:");
      const next={...selected,variants:(data||[]) as VariantRow[]};
      setSelected(next);setProducts(rows=>rows.map(item=>item.id===selected.id?next:item));
      setVariantDraft({size:"",colorId:""});
      await reloadColors(true);
      setNotice(ar?"تمت إضافة المتغير.":"Variant added.");
    }catch(caught){setError(getDatabaseError(caught,language));}
    setVariantSaving(false);
  }
  async function refreshSelectedVariants(productId:string){
    if(!supabase)return;
    const {data,error}=await (supabase as any).from("product_variants").select("id,product_id,size_code,color_code,color_id,barcode,attributes,is_active").eq("product_id",productId).order("size_code");
    if(error)throw error;
    invalidateQueryCache("products:");
    const rows=(data||[]) as VariantRow[];
    setProducts(list=>list.map(item=>item.id===productId?{...item,variants:rows}:item));
    setSelected(current=>current&&current.id===productId?{...current,variants:rows}:current);
  }
  async function removeItemColour(productId:string,colorId:string){
    if(!canWrite)return;
    setColourBusy(colorId);setColourMessage("");
    try{
      await unlinkProductColor(productId,colorId);
      await refreshSelectedVariants(productId);
      await reloadColors(true);
      setColourMessage(t.colourUnlinked);
    }catch(caught){setColourMessage(colorUnlinkBlockedMessage(caught,language));}
    setColourBusy("");
  }
  async function relinkItemColour(productId:string,colorId:string){
    if(!canWrite)return;
    setColourBusy(colorId);setColourMessage("");
    try{
      await linkProductColor(productId,colorId);
      await refreshSelectedVariants(productId);
      await reloadColors(true);
      setColourMessage(t.colourRelinked);setLinkColorId("");
    }catch(caught){setColourMessage(colorUnlinkBlockedMessage(caught,language));}
    setColourBusy("");
  }
  async function openUnitMappings(item:ProductView){
    if(!supabase)return;setError("");setUnitProduct(item);setProductUnits([]);
    const {data,error}=await supabase.from("product_units").select("id,product_id,unit_code,conversion_to_base,is_base,is_purchase_unit,is_sales_unit").eq("product_id",item.id).order("unit_code");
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

  function printLabelHtml(html:string){
    const frame=document.createElement("iframe");
    frame.setAttribute("aria-hidden","true");
    frame.style.cssText="position:fixed;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
    document.body.appendChild(frame);
    const doc=frame.contentDocument;
    if(!doc){frame.remove();setError(t.barcodePrintError);return;}
    doc.open();doc.write(html);doc.close();
    const win=frame.contentWindow;
    const cleanup=()=>window.setTimeout(()=>frame.remove(),500);
    win?.addEventListener("afterprint",cleanup,{once:true});
    window.setTimeout(()=>{try{win?.focus();win?.print();}catch{setError(t.barcodePrintError);cleanup();}},300);
  }
  function printLabels(item:ProductView){
    const labels=item.barcode?.trim()?[{barcode:item.barcode.trim(),detail:""}]:[];
    const printable=labels.length?labels:[{barcode:item.sku,detail:""}];
    const supported=printable.filter(label=>code39Svg(label.barcode));
    if(!supported.length){setError(ar?"لا يوجد باركود صالح للطباعة. يدعم الملصق Code 39: الأرقام والحروف الإنجليزية الكبيرة وبعض الرموز.":"No printable barcode. Code 39 supports digits, uppercase English letters and selected symbols.");return;}
    const title=escapePrintText(ar?item.name_ar:(item.name_en||item.name_ar));
    const cards=supported.map(label=>'<article class="label"><strong>'+title+'</strong><small>'+escapePrintText(shortDocumentNumber(item.sku))+(label.detail?' · '+escapePrintText(label.detail):'')+'</small>'+code39Svg(label.barcode)+'<b>'+escapePrintText(label.barcode)+'</b></article>').join("");
    const html='<!doctype html><html lang="'+(ar?'ar':'en')+'" dir="'+(ar?'rtl':'ltr')+'"><head><meta charset="utf-8"><title>'+escapePrintText(t.printLabels)+' - '+escapePrintText(shortDocumentNumber(item.sku))+'</title><style>@page{size:A4;margin:7mm}*{box-sizing:border-box}body{margin:0;font-family:"Times New Roman",serif;color:#111}.sheet{display:grid;grid-template-columns:repeat(3,50mm);grid-auto-rows:30mm;gap:2mm;justify-content:center;align-content:start}.label{width:50mm;height:30mm;border:1px dashed #aaa;padding:2mm 2.5mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden;break-inside:avoid}.label strong{font-size:9pt;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label small{font-size:7pt;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label svg{width:100%;height:13mm;display:block}.label b{font-family:Arial,sans-serif;font-size:8pt;letter-spacing:1px}@media screen{body{background:#eee;padding:12px}.sheet{background:white;padding:7mm;width:210mm;min-height:297mm;margin:auto;box-shadow:0 2px 12px #0002}.print{position:fixed;top:12px;inset-inline-end:12px;padding:9px 18px}}@media print{.print{display:none!important}.label{border-color:#ddd}}</style></head><body><button class="print" onclick="window.print()">'+(ar?'طباعة':'Print')+'</button><main class="sheet">'+cards+'</main></body></html>';
    setError("");printLabelHtml(html);
  }

  function exportProducts(){
    downloadExcelFile("Products",[t.sku,t.name,t.kind,t.unit,t.barcode,t.reorder,ar?"الرصيد الحالي":"Current Balance",t.active],sorted.map(p=>[shortDocumentNumber(p.sku),ar?p.name_ar:(p.name_en||p.name_ar),kindLabel(p.product_kind),units.find(u=>u.code===p.base_unit)?.[ar?"name_ar":"name_en"]||p.base_unit,p.barcode||"",Number(p.reorder_level||0),p.product_kind==="service"?0:Number(productBalances[p.id]||0),p.is_active?t.activeLabel:t.inactiveLabel]));
  }
  return <section>
    <div className="module-toolbar">
      <div><h2>{t.title}</h2><p>{t.subtitle}</p></div>
    </div>
    <div className="production-filter-row">
      <div className="user-search">
        <Search size={16}/>
        <input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/><button type="button" className="catalog-button icon-only-action" style={{marginInlineStart:6}} onClick={()=>setSearchCameraOpen(true)} title={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"} aria-label={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"}><Camera size={16}/></button>
      </div>
      <span className="production-filter-spacer"/>
      <button className="catalog-button" onClick={()=>setColorCatalogOpen(true)}><Palette size={16}/>{ar?"دليل الألوان":"Colours"}</button>
      {canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.add}</button>}
      <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={exportProducts} afterExport={canWrite?<ProductExcelImport language={language} canWrite={canWrite} warehouses={warehouses} units={units} productTypes={productTypes} onImported={()=>void load(true)}/>:null}/>
    </div>
    <div className="catalog-summary">
      <article><span>{ar?"أصناف مطابقة للفلتر":"Items matching filters"}</span><strong>{productTotal}</strong></article>
      <article><span>{ar?"أصناف نشطة (الكل)":"Active Items (all)"}</span><strong>{activeProductTotal}</strong></article>
      <article><span>{ar?"متغيرات (الكل)":"Variants (all)"}</span><strong>{variantTotal}</strong></article>
    </div>
    <div className="panel catalog-table-panel">
      <div className="panel-toolbar">
        <div className="panel-heading-row"><Package size={18}/><strong>{ar?"الأصناف المسجلة":"Registered Items"}</strong></div>
        <select value={filter} onChange={e=>setFilter(e.target.value)} aria-label={t.all}>
          <option value="all">{t.all}</option>{productTypes.map(type=><option key={type.code} value={type.code}>{ar?type.name_ar:(type.name_en||type.name_ar)}</option>)}
        </select>
      </div>
      <div className="table-wrap"><table><thead><tr>{visibleColumns.image!==false&&<th aria-label={ar?"صورة الصنف":"Item image"}/>}{(["sku","name","kind","unit","barcode","reorder","balance","purchasePrice","totalCost","variants","unitMappings","active"] as const).filter(key=>visibleColumns[key]).map(key=><th key={key}><button type="button" className={`table-sort-button${sortKey===key?" active":""}`} onClick={()=>toggleSort(key)} aria-label={`${labels[key]}: ${sortKey===key?(sortDirection==="asc"?"ascending":"descending"):"sort"}`}>{labels[key]}</button></th>)}{visibleColumns.actions&&<th>{t.actions}</th>}</tr></thead>
        <tbody>{visibleProducts.map(p=><tr key={p.id} title={t.movement} style={{cursor:"pointer"}} onClick={e=>{if((e.target as HTMLElement).closest("button,a,input,select,textarea,label,[role='button']"))return;setMovementProduct(p);}}>
          <td data-label={labels.image}>{visibleColumns.image!==false&&productImages[p.id]&&<ProductImageButton label={`${ar?"عرض صورة":"View image of"} ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onOpen={()=>setImageViewer({url:productImages[p.id],title:ar?p.name_ar:(p.name_en||p.name_ar),mime:"image/jpeg"})}/>}</td>
          {visibleColumns.sku&&<td data-label={t.sku} className="document-number">{shortDocumentNumber(p.sku)}</td>}
          {visibleColumns.name&&<td data-label={t.name} className="product-name-cell">{canWrite?<button type="button" className="product-name-link" title={t.edit} aria-label={`${t.edit}: ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onClick={e=>{e.stopPropagation();openEdit(p);}}><strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong></button>:<strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong>}</td>}
          {visibleColumns.kind&&<td data-label={t.kind}><span className="type-chip" title={`${t.canManufacture}: ${p.can_manufacture===null||p.can_manufacture===undefined?t.unclassified:p.can_manufacture?t.yesOpt:t.noOpt} · ${t.canPurchaseReady}: ${p.can_purchase_ready===null||p.can_purchase_ready===undefined?t.unclassified:p.can_purchase_ready?t.yesOpt:t.noOpt}`}>{kindLabel(p.product_kind)}</span></td>}
          {visibleColumns.unit&&<td data-label={t.unit}>{units.find(u=>u.code===p.base_unit)?.[ar?"name_ar":"name_en"] ?? p.base_unit}</td>}
          {visibleColumns.barcode&&<td data-label={t.barcode}>{p.barcode||"—"}</td>}{visibleColumns.reorder&&<td data-label={t.reorder} className={((Number(p.reorder_level))<0?"negative-value":"")}>{Number(p.reorder_level).toLocaleString("en-US")}</td>}{visibleColumns.balance&&<td data-label={labels.balance} className={((Number(productBalances[p.id]||0))<0?"negative-value":"")}>{p.product_kind==="service"?"—":<button type="button" className="balance-value-link" title={t.movementReport} aria-label={`${t.movementReport}: ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onClick={e=>{e.stopPropagation();setMovementProduct(p);}}>{Number(productBalances[p.id]||0).toLocaleString("en-US",{maximumFractionDigits:3})}</button>}</td>}{visibleColumns.purchasePrice&&<td data-label={labels.purchasePrice} className={((Number(productCosts[p.id]?.unitCost||0))<0?"negative-value":"")}>{p.product_kind==="service"?"—":`${Number(productCosts[p.id]?.unitCost||0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:2})}\u00A0${currencyLabel(baseCurrency,ar)}`}</td>}{visibleColumns.totalCost&&<td data-label={labels.totalCost} className={((Number(productCosts[p.id]?.totalCost||0))<0?"negative-value":"")}>{p.product_kind==="service"?"—":`${Number(productCosts[p.id]?.totalCost||0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:2})}\u00A0${currencyLabel(baseCurrency,ar)}`}</td>}
          {visibleColumns.variants&&<td data-label={t.variants}>{p.product_kind!=="service"&&(p.product_kind==="finished_good"||p.has_colors||p.variant_count>0)?<button className="catalog-button icon-only-action" onClick={()=>{setSelected(p);setVariantDraft({size:"",colorId:""});setError("");}} title={p.variant_count?`${p.variant_count} ${t.variantCount}`:t.variants} aria-label={p.variant_count?`${p.variant_count} ${t.variantCount}`:t.variants}><Layers size={15}/></button>:"—"}</td>}
          {visibleColumns.unitMappings&&<td data-label={t.unitMappings}><button className="catalog-button icon-only-action" onClick={()=>void openUnitMappings(p)} title={t.unitMappings} aria-label={t.unitMappings}><ArrowLeftRight size={15}/></button></td>}
          {visibleColumns.active&&<td data-label={t.active}><span className={`stock-pill ${p.is_active?"":"low"}`}>{p.is_active?t.activeLabel:t.inactiveLabel}</span></td>}{visibleColumns.actions&&<td data-label={t.actions}><div className="catalog-actions"><button type="button" className="catalog-button icon-only-action primary" onClick={e=>{e.stopPropagation();printLabels(p);}} title={t.printLabels} aria-label={t.printLabels}><Printer size={15}/></button>{canWrite&&<><button className="catalog-button icon-only-action" disabled={busy} onClick={()=>openEdit(p)} title={t.edit} aria-label={t.edit}><Pencil size={15}/></button><button className="catalog-button icon-only-action" disabled={busy} onClick={()=>void toggleActive(p)} title={p.is_active?t.deactivate:t.activate} aria-label={p.is_active?t.deactivate:t.activate}><Power size={15}/></button></>}</div></td>}
        </tr>)}</tbody><tfoot><tr>{visibleColumns.image!==false&&<th/>}{visibleColumns.sku&&<th>{ar?"الإجمالي":"Total"}: {sorted.length}</th>}{visibleColumns.name&&<th/>}{visibleColumns.kind&&<th/>}{visibleColumns.unit&&<th/>}{visibleColumns.barcode&&<th/>}{visibleColumns.reorder&&<th>—</th>}{visibleColumns.balance&&<th/>}{visibleColumns.purchasePrice&&<th/>}{visibleColumns.totalCost&&<th/>}{visibleColumns.variants&&<th/>}{visibleColumns.unitMappings&&<th/>}{visibleColumns.active&&<th/>}{visibleColumns.actions&&<th/>}</tr></tfoot></table>{visibleProducts.length<sorted.length&&<div className="load-more"><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleProducts.length} / {sorted.length})</button></div>}<div style={{display:"flex",justifyContent:"flex-end",padding:"8px"}}><button type="button" className="catalog-button" onClick={()=>setShowColumnPicker(v=>!v)}>{ar?"اختيار الأعمدة":"Choose columns"}</button></div>{showColumnPicker&&<div style={{display:"flex",flexWrap:"wrap",gap:12,padding:"8px 12px"}}>{Object.entries(labels).map(([key,label])=><label key={key} style={{display:"inline-flex",alignItems:"center",gap:5}}><input type="checkbox" checked={!!visibleColumns[key]} onChange={e=>setVisibleColumns(v=>({...v,[key]:e.target.checked}))}/>{label}</label>)}</div>}
      {hasMoreProducts&&<div className="table-pagination"><span>{ar?`تم تحميل ${products.length} من ${productTotal} صنف`:`Loaded ${products.length} of ${productTotal} items`}</span><button type="button" className="catalog-button" onClick={loadMoreProducts} disabled={loadingMore}>{loadingMore?(ar?"جارٍ التحميل...":"Loading..."):(ar?"تحميل المزيد":"Load more")}</button></div>}
      {loading&&<div className="empty-state">{t.loading}</div>}
      {!loading&&filtered.length===0&&<div className="empty-state"><AlertTriangle size={19}/><div>{t.empty}</div></div>}
      </div>
    </div>
    {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}
    {error&&<div className="auth-message error" role="alert">{error}</div>}
    {unitProduct&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setUnitProduct(null);}}><div className="catalog-modal unit-mappings-modal" role="dialog" aria-modal="true">
      <div className="document-detail-heading variants-heading"><div><span className="eyebrow">{t.unitMappings}</span><h2>{ar?unitProduct.name_ar:unitProduct.name_en||unitProduct.name_ar}</h2><p>{shortDocumentNumber(unitProduct.sku)} · {ar?"الوحدة الأساسية":"Base unit"}: {unitProduct.base_unit}</p></div><button className="catalog-button icon-only-action" onClick={()=>setUnitProduct(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      <div className="variants-overview"><article><span>{t.unitMappings}</span><strong>{productUnits.length}</strong></article><article><span>{ar?"الوحدة الأساسية":"Base unit"}</span><strong>{unitProduct.base_unit}</strong></article><article><span>{t.purchaseUnit}</span><strong>{productUnits.filter(row=>row.is_purchase_unit).length}</strong></article></div>
      {productUnits.length?<div className="unit-mapping-list">{productUnits.map(row=>{const label=units.find(unit=>unit.code===row.unit_code)?.[ar?"name_ar":"name_en"]||row.unit_code;return <article className="unit-mapping-card" key={row.id}>
        <div className="unit-mapping-main"><span className="unit-mapping-icon"><ArrowLeftRight size={16}/></span><div><strong>{label}</strong><small>{row.unit_code} · × {Number(row.conversion_to_base).toLocaleString("en-US",{maximumFractionDigits:6})} {unitProduct.base_unit}</small></div></div>
        <label className="unit-mapping-factor"><span>{t.conversion}</span><input type="number" min="0.000001" step="0.000001" value={row.conversion_to_base} onChange={e=>setProductUnits(rows=>rows.map(x=>x.id===row.id?{...x,conversion_to_base:Number(e.target.value)}:x))}/></label>
        <label className="unit-mapping-flag"><input type="checkbox" checked={row.is_purchase_unit} onChange={e=>setProductUnits(rows=>rows.map(x=>x.id===row.id?{...x,is_purchase_unit:e.target.checked}:x))}/><span>{t.purchaseUnit}</span></label>
        <label className="unit-mapping-flag"><input type="checkbox" checked={row.is_sales_unit} onChange={e=>setProductUnits(rows=>rows.map(x=>x.id===row.id?{...x,is_sales_unit:e.target.checked}:x))}/><span>{t.salesUnit}</span></label>
        <button className="catalog-button icon-only-action primary" disabled={unitSaving||!canWrite||Number(row.conversion_to_base)<=0} onClick={()=>void saveUnitMapping(row)} title={t.saveUnit} aria-label={t.saveUnit}><Save size={15}/></button>
      </article>})}</div>:<div className="variants-empty"><Package size={26}/><strong>{t.noMappings}</strong><span>{t.unitMappingsHint}</span></div>}
      {canWrite&&<form className="variants-add" onSubmit={addUnitMapping}><div className="variants-add-heading"><strong>{t.addUnit}</strong><small>{t.unitMappings}</small></div><div className="catalog-form unit-mapping-form"><label>{t.unit}<PlaceholderSelect value={unitDraft.unit_code} required hint={ar?"اختر الوحدة":"Select unit"} label={t.unit} onChange={e=>setUnitDraft(v=>({...v,unit_code:e.target.value}))}>{units.filter(unit=>unit.code!==unitProduct.base_unit&&!productUnits.some(row=>row.unit_code===unit.code)).map(unit=><option key={unit.code} value={unit.code}>{ar?unit.name_ar:(unit.name_en||unit.name_ar)}</option>)}</PlaceholderSelect></label><label>{t.conversion}<input type="number" min="0.000001" step="0.000001" value={unitDraft.conversion} onChange={e=>setUnitDraft(v=>({...v,conversion:e.target.value}))} required/></label><label className="unit-mapping-check"><input type="checkbox" checked={unitDraft.purchase} onChange={e=>setUnitDraft(v=>({...v,purchase:e.target.checked}))}/><span>{t.purchaseUnit}</span></label><label className="unit-mapping-check"><input type="checkbox" checked={unitDraft.sales} onChange={e=>setUnitDraft(v=>({...v,sales:e.target.checked}))}/><span>{t.salesUnit}</span></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setUnitProduct(null)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={unitSaving||!unitDraft.unit_code}>{unitSaving?"…":t.addUnit}</button></div></form>}
      {!canWrite&&<div className="catalog-form-actions"><button className="catalog-button" onClick={()=>setUnitProduct(null)}>{t.cancel}</button></div>}
    </div></div>}
    {selected&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null);}}><div className="catalog-modal variants-modal" role="dialog" aria-modal="true">
      <div className="document-detail-heading variants-heading"><div><span className="eyebrow">{t.variants}</span><h2>{ar?selected.name_ar:selected.name_en||selected.name_ar}</h2><p>{shortDocumentNumber(selected.sku)} · {selected.variants.length} {t.variantCount}</p></div><button className="catalog-button icon-only-action" onClick={()=>setSelected(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      <div className="variants-overview"><article><span>{t.variants}</span><strong>{selected.variants.length}</strong></article><article><span>{t.size}</span><strong>{new Set(selected.variants.map(v=>v.size_code).filter(Boolean)).size}</strong></article><article><span>{t.color}</span><strong>{new Set(selected.variants.map(v=>v.color_code).filter(Boolean)).size}</strong></article></div>
      {selected.variants.length?<div className="variants-grid">{selected.variants.map(v=>{const linkedColor=(v.color_id&&colorById.get(v.color_id))||(!v.color_id&&v.color_code?colorByName.get(v.color_code):undefined);return <div className="variant-chip" key={v.id}><span className="variant-chip-icon">{linkedColor?.hex_code?<span className="color-dot" style={{background:linkedColor.hex_code}} aria-hidden="true"/>:<Layers size={15}/>}</span><div><strong>{v.size_code||"—"}</strong><small>{linkedColor?colorLabel(linkedColor,ar):(v.color_code||"—")}</small></div></div>;})}</div>:<div className="variants-empty"><Layers size={26}/><strong>{t.noVariants}</strong><span>{t.variantsHint}</span></div>}
      {selected.variants.some(v=>v.color_id)&&(()=>{
        const groups=new Map<string,{sizes:Set<string>;active:boolean}>();
        for(const variant of selected.variants){
          if(!variant.color_id)continue;
          const entry=groups.get(variant.color_id)||{sizes:new Set<string>(),active:false};
          if(variant.size_code)entry.sizes.add(variant.size_code);
          if(variant.is_active!==false)entry.active=true;
          groups.set(variant.color_id,entry);
        }
        const linked=new Set(groups.keys());
        return <div className="item-colour-manager">
          <div className="item-colour-head"><strong>{t.itemColours}</strong><small>{t.colourMgmtHint}</small></div>
          {colourMessage&&<div className="item-colour-message" role="status">{colourMessage}</div>}
          <div className="item-colour-chips">
            {[...groups.entries()].map(([colorId,entry])=>{
              const color=colorById.get(colorId);
              const label=color?colorLabel(color,ar):"—";
              return <div className={`item-colour-chip${entry.active?"":" inactive"}`} key={colorId}>
                <span className="color-dot" style={color?.hex_code?{background:color.hex_code}:undefined} aria-hidden="true"/>
                <span className="item-colour-name">{label}</span>
                <small>{entry.sizes.size?`${entry.sizes.size} ${t.size}`:`${t.variantCount}`}{entry.active?"":` · ${t.colourHistory}`}</small>
                {canWrite&&(entry.active
                  ?<button type="button" className="catalog-button icon-only-action" disabled={colourBusy===colorId} title={t.removeColour} aria-label={`${t.removeColour} — ${label}`} onClick={()=>void removeItemColour(selected.id,colorId)}>{colourBusy===colorId?"…":<X size={13}/>}</button>
                  :<button type="button" className="catalog-button" disabled={colourBusy===colorId} onClick={()=>void relinkItemColour(selected.id,colorId)}>{colourBusy===colorId?"…":t.relinkColour}</button>)}
              </div>;
            })}
          </div>
          {canWrite&&<div className="item-colour-link">
            <ColorSelect colors={colors.filter(color=>color.is_active&&!linked.has(color.id))} value={linkColorId} onChange={setLinkColorId} onCreated={()=>void reloadColors(true)} canManage={canWrite} language={language} label={t.linkColour} hint={t.chooseColourToLink}/>
            <button type="button" className="catalog-button" disabled={!linkColorId||colourBusy===linkColorId} onClick={()=>void relinkItemColour(selected.id,linkColorId)}>{t.linkColour}</button>
          </div>}
        </div>;
      })()}
      {selected.has_colors&&<ColorIssuePolicyEditor productId={selected.id} colors={colors} language={language} canManage={canWrite}/>}
      {canWrite&&<form className="variants-add" onSubmit={addVariant}><div className="variants-add-heading"><strong>{t.addVariant}</strong><small>{t.variantsHint}</small></div><div className="catalog-form variants-form"><label>{t.size}<input value={variantDraft.size} onChange={e=>setVariantDraft(v=>({...v,size:e.target.value}))}/></label><label>{t.color}<ColorSelect colors={colors} value={variantDraft.colorId} onChange={colorId=>setVariantDraft(v=>({...v,colorId}))} onCreated={()=>void reloadColors(true)} canManage={canWrite} language={language} label={t.color}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setSelected(null)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={variantSaving}>{variantSaving?"…":t.addVariant}</button></div></form>}{!canWrite&&<div className="catalog-form-actions"><button className="catalog-button" onClick={()=>setSelected(null)}>{t.cancel}</button></div>}
    </div></div>}
    {showForm&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowForm(false);}}><div className="catalog-modal product-editor-modal wide" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2 id="product-modal-title">{editingId?t.edit:t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button icon-only-action" onClick={()=>setShowForm(false)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
      <form onSubmit={submit}><div className="catalog-form">
        {editingId?<label className="product-field product-field-span2">{t.sku}<input dir="ltr" value={draft.sku} readOnly aria-readonly="true"/><small className="product-field-hint">{t.autoSkuLocked}</small></label>:<label className="product-field product-field-span2">{t.warehouse}<PlaceholderSelect value={draft.warehouseId} required hint={ar?"اختر المخزن":"Select warehouse"} label={t.warehouse} onChange={e=>setDraft({...draft,warehouseId:e.target.value})}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect><small className="product-field-hint">{t.autoSku}</small></label>}
        <label className="product-field">{t.kind}<select value={draft.kind} onChange={e=>{const kind=e.target.value as ProductKind;setDraft({...draft,kind});if(kind!=="finished_good"&&kind!=="purchased_good"){setPendingImage(null);setPendingImageUrl("");}}}>{productTypes.map(type=><option key={type.code} value={type.code}>{ar?type.name_ar:(type.name_en||type.name_ar)}</option>)}</select></label>
        <label className="product-field">{t.canManufacture}<select value={draft.canManufacture} onChange={e=>setDraft({...draft,canManufacture:e.target.value})}><option value="">{t.unclassified}</option><option value="true">{t.yesOpt}</option><option value="false">{t.noOpt}</option></select></label>
        <label className="product-field">{t.canPurchaseReady}<select value={draft.canPurchaseReady} onChange={e=>setDraft({...draft,canPurchaseReady:e.target.value})}><option value="">{t.unclassified}</option><option value="true">{t.yesOpt}</option><option value="false">{t.noOpt}</option></select></label>
        <label className="product-field">{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label>
        <label className="product-field">{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
        <label className="product-field">{t.unit}<PlaceholderSelect value={draft.unit} hint={ar?"اختر الوحدة":"Select unit"} label={t.unit} onChange={e=>setDraft({...draft,unit:e.target.value})}>{units.map(u=><option key={u.code} value={u.code}>{ar?u.name_ar:(u.name_en||u.name_ar)}</option>)}</PlaceholderSelect></label>
        <label className="product-field">{t.reorder}<input type="number" min="0" step="0.0001" value={draft.reorder} onChange={e=>setDraft({...draft,reorder:e.target.value})}/></label>
        <label className="product-field product-field-barcode product-barcode-row">{t.barcode}<span className="product-barcode-input-row"><input dir="ltr" value={draft.barcode} onChange={e=>setDraft({...draft,barcode:e.target.value})}/><button type="button" className="catalog-button" onClick={()=>setBarcodeScannerOpen(true)} title={ar?"مسح الباركود بكاميرا الموبايل":"Scan barcode with phone camera"} aria-label={ar?"مسح الباركود بكاميرا الموبايل":"Scan barcode with phone camera"}><Camera size={15}/>{ar?"مسح":"Scan"}</button></span></label>
        {(draft.kind==="finished_good"||draft.kind==="purchased_good")&&<div className="full product-image-panel product-image-field">
          <div className="product-image-copy"><strong>{t.imageSection}</strong><small>{ar?"إن وُجدت صورة للصنف ستظهر أيقونة صغيرة بجانبه في الجدول والفواتير، والضغط عليها يعرض الصورة بحجم مناسب.":"If the item has an image, a small icon appears beside it in the table and invoices; clicking it shows the image at a proper size."}</small></div>
          <div className="product-image-body">
            <div className="product-image-preview">{(pendingImageUrl||editingImageUrl)?<img src={pendingImageUrl||editingImageUrl} alt={ar?"صورة الصنف":"Item image"}/>:<Package size={26}/>}</div>
            <div className="product-image-actions">
              <label className="catalog-button product-image-check"><input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e=>{const file=e.target.files?.[0]||null;setPendingImage(file);setPendingImageUrl(file?URL.createObjectURL(file):"");setImageDeleteConfirm(false);}}/><span>{pendingImage?(ar?"تغيير الصورة المختارة":"Change selected image"):(editingImage?(ar?"استبدال الصورة الحالية":"Replace current image"):(ar?"رفع صورة الصنف":"Upload item image"))}</span></label>
              <label className="catalog-button product-image-check"><input type="file" accept="image/*" capture hidden onChange={e=>{const file=e.target.files?.[0]||null;setPendingImage(file);setPendingImageUrl(file?URL.createObjectURL(file):"");setImageDeleteConfirm(false);}}/><Camera size={15}/><span>{ar?"تصوير بالكاميرا":"Take a photo"}</span></label>
              {(pendingImageUrl||editingImageUrl)&&!imageDeleteConfirm&&<button type="button" className="catalog-button product-image-delete" onClick={()=>setImageDeleteConfirm(true)}><Trash2 size={15}/>{ar?"حذف الصورة":"Delete image"}</button>}
              {imageDeleteConfirm&&<><button type="button" className="catalog-button" onClick={()=>void deleteCurrentImage()}>{ar?"تأكيد حذف الصورة":"Confirm image deletion"}</button><button type="button" className="catalog-button" onClick={()=>setImageDeleteConfirm(false)}>{t.cancel}</button></>}
              {pendingImage&&<button type="button" className="catalog-button" onClick={()=>{setPendingImage(null);setPendingImageUrl("");}}>{ar?"إلغاء الاختيار":"Clear selection"}</button>}
            </div>
          </div>
        </div>}
        {!editingId&&draft.kind==="finished_good"&&<label className="product-field product-field-span2">{t.sizes}<input value={draft.sizes} onChange={e=>setDraft({...draft,sizes:e.target.value})}/></label>}
        {draft.kind!=="service"&&<div className="product-field product-field-span2"><div className="color-tracking-panel"><div className="color-tracking-head"><label className="color-tracking-toggle"><input type="checkbox" checked={draftTracksColors} onChange={e=>setDraftTracksColors(e.target.checked)}/>{ar?"يتتبع اللون":"Tracks colours"}</label>{draftTracksColors&&<button type="button" className="catalog-button" onClick={()=>setPaletteOpen(true)}><Plus size={14}/>{ar?"إضافة لون":"Add colour"}</button>}</div>{draftTracksColors&&<div className="color-tracking-chips">{colors.filter(color=>color.is_active||draftColorIds.includes(color.id)).map(color=><button type="button" key={color.id} className={`color-tracking-chip${draftColorIds.includes(color.id)?"":" off"}`} aria-pressed={draftColorIds.includes(color.id)} onClick={()=>setDraftColorIds(ids=>ids.includes(color.id)?ids.filter(id=>id!==color.id):[...ids,color.id])}><span className={`color-dot${color.hex_code?"":" empty"}`} style={color.hex_code?{background:color.hex_code}:undefined} aria-hidden="true"/>{colorLabel(color,ar)}</button>)}</div>}{draftTracksColors&&!draftColorIds.length&&<small className="caption">{ar?"اختر لوناً واحداً على الأقل — بدون ألوان لا يمكن ترحيل حركة لهذا الصنف.":"Pick at least one colour — without colours no movement can be posted for this item."}</small>}{draftTracksColors&&<small className="color-tracking-hint">{ar?"الكميات القديمة المسجلة قبل تفعيل الألوان تبقى «غير مصنّفة» حتى توزّعها من صفحة المخزون ← تبويب «توزيع الألوان».":"Quantities recorded before colour tracking stay unclassified until you split them from Inventory → Colour Allocation."}</small>}</div></div>}
      </div>
      {!editingId&&draft.kind==="finished_good"&&<p style={{fontSize:11,color:"var(--erp-muted)"}}>{t.variantsHint}</p>}
      {!units.length&&<p className="field-error">{t.noUnits}</p>}
      {error&&<div className="field-error">{error}</div>}
      <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShowForm(false)}>{t.cancel}</button><button type="submit" disabled={busy||!units.length||(!editingId&&!warehouses.length)} className="catalog-button primary"><Plus size={15}/>{busy?"…":editingId?t.update:t.create}</button></div>
      </form>
    </div></div>}
    {movementProduct&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setMovementProduct(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.movementReport}</h2><p>{ar?movementProduct.name_ar:movementProduct.name_en||movementProduct.name_ar} · {shortDocumentNumber(movementProduct.sku)}</p></div><button className="catalog-button icon-only-action" onClick={()=>setMovementProduct(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{movementLoading?<div className="empty-state">{t.loading}</div>:productMovements.length===0?<div className="empty-state">{t.noMovements}</div>:<div className="table-wrap"><table><thead><tr><th>{ar?"التاريخ":"Date"}</th><th>{ar?"النوع":"Type"}</th><th>{t.warehouse}</th><th>{ar?"وارد":"Inbound"}</th><th>{ar?"منصرف":"Outbound"}</th><th>{t.unit}</th><th>{t.runningBalance}</th><th>{t.sourceDocument}</th></tr></thead><tbody>{[...movementProductRows].reverse().map((m:any)=><tr key={m.id}><td>{formatDate(m.movement_date)}</td><td>{movementTypeLabel(m.movement_type,ar)}</td><td>{warehouses.find(w=>w.id===m.warehouse_id)?.[ar?"name_ar":"name_en"]||"—"}</td><td className={((Number(m.quantity_in||0))<0?"negative-value":"")}>{fmtQty(m.quantity_in)}</td><td className={((Number(m.quantity_out||0))<0?"negative-value":"")}>{fmtQty(m.quantity_out)}</td><td>{m.unit_code||"—"}</td><td className={((Number(m.running||0))<0?"negative-value":"")}>{fmtQty(m.running)}</td><td>{m.sourceLabel||"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {movementProductRows.length}</th><th/><th/><th>{fmtQty(movementProductRows.reduce((s:number,m:any)=>s+Number(m.quantity_in||0),0))}</th><th>{fmtQty(movementProductRows.reduce((s:number,m:any)=>s+Number(m.quantity_out||0),0))}</th><th/><th>{movementProductRows.length?fmtQty(movementProductRows[movementProductRows.length-1].running):"—"}</th><th/></tr></tfoot></table>{movementProductRows.length>0&&<div style={{paddingTop:8,fontWeight:600}}>{ar?"إجمالي وارد / إجمالي منصرف: ":"Total Inbound / Outbound: "}{Number(movementProductTotals.incoming||0).toLocaleString("en-US")} / {Number(movementProductTotals.outgoing||0).toLocaleString("en-US")}</div>}</div>}</div></div>}
{imageViewer&&<AttachmentViewer target={imageViewer} language={language} onClose={()=>setImageViewer(null)}/>}
    <ColorCatalogDialog open={colorCatalogOpen} colors={colors} onClose={()=>setColorCatalogOpen(false)} onReload={()=>reloadColors(true)} canManage={canWrite} language={language}/>
    <ColorPickerDialog open={paletteOpen} colors={colors} canManage={canWrite} language={language} onClose={()=>setPaletteOpen(false)} onCreated={color=>{setDraftColorIds(ids=>ids.includes(color.id)?ids:[...ids,color.id]);setDraftTracksColors(true);void reloadColors(true);}}/>
    {searchCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setSearchCameraOpen(false);setQuery(code);}} onClose={()=>setSearchCameraOpen(false)}/>}
    {barcodeScannerOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setBarcodeScannerOpen(false);setDraft(v=>({...v,barcode:code}));}} onClose={()=>setBarcodeScannerOpen(false)}/>}
  </section>;
}