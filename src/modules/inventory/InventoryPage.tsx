import { formatDate } from "../../lib/format";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Search, ArrowDownLeft, ArrowUpRight, RefreshCw, X, CheckCircle2 } from "lucide-react";
import type { Language } from "../../i18n";
import type { Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString } from "../../lib/erp";
import DateRangeFilter from "../../components/DateRangeFilter";

type Tab="balances"|"movements"|"transfers"|"counts"|"valuation"|"fifo_aging";
type FifoRow={warehouse_id:string;warehouse_code:string;warehouse_name_ar:string;warehouse_name_en:string;product_id:string;sku:string;product_name_ar:string;product_name_en:string|null;variant_id:string|null;size_code:string|null;color_code:string|null;layer_date:string;age_days:number;age_bucket:string;quantity_remaining:number;unit_cost:number;inventory_value:number;base_currency:string};
type ValuationRow={warehouse_id:string;warehouse_code:string;warehouse_name_ar:string;warehouse_name_en:string;product_id:string;sku:string;product_name_ar:string;product_name_en:string|null;variant_id:string|null;size_code:string|null;color_code:string|null;quantity_on_hand:number;inventory_value:number;average_unit_cost:number;movement_count:number;valuation_status:string};
const stockTransferPostingEnabled=true;
type UnitMapping=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_purchase_unit"|"is_sales_unit">;
type Product={id:string;sku:string;name_ar:string;name_en:string|null;base_unit:string;barcode:string|null;units:UnitMapping[]};
type Warehouse={id:string;code:string;name_ar:string;name_en:string};
type Movement={id:string;movement_date:string;movement_type:string;quantity_in:number;quantity_out:number;product_id:string;warehouse_id:string;unit_code:string|null;unit_cost:number;variant_id:string|null;source_document_id:string|null;purchase_receipt_id:string|null;purchase_return_id:string|null;sales_return_id:string|null;transfer_id:string|null;stock_count_id:string|null;production_order_id:string|null;production_receipt_id:string|null;subcontract_job_id:string|null;subcontract_job_receipt_id:string|null};
type Transfer={id:string;transfer_number:string;transfer_date:string;source_warehouse_id:string;destination_warehouse_id:string;status:string;product_id:string;variant_id:string|null;entered_quantity:number;unit_code:string};
type StockCount={id:string;count_number:string;count_date:string;warehouse_id:string;status:string;notes:string|null;journal_id:string|null};
type CountLine={id:string;stock_count_id:string;product_id:string;variant_id:string|null;system_quantity:number;counted_quantity:number|null;variance_quantity:number|null;unit_cost:number;unit_code:string|null;notes:string|null};
type Variant={id:string;product_id:string;size_code:string|null;color_code:string|null;barcode:string|null};
async function fetchAll(query:any){const rows:any[]=[];let offset=0;while(true){const {data,error}=await query.range(offset,offset+999);if(error)throw error;const page=data||[];rows.push(...page);if(page.length<1000)break;offset+=1000;}return rows;}
const words={
 ar:{title:"حركات وأرصدة المخزون",subtitle:"الأرصدة محسوبة مباشرة من دفتر حركات المخزون",balances:"أرصدة المخزون",movements:"سجل الحركات",transfers:"التحويلات المخزنية",counts:"الجرد والتسويات",valuation:"تقييم المخزون",fifo_aging:"طبقات FIFO وأعمار المخزون",layerDate:"تاريخ دخول الطبقة",ageDays:"عمر المخزون (يوم)",ageBucket:"شريحة العمر",remainingQty:"الكمية المتبقية",inventoryValue:"قيمة المخزون",averageCost:"متوسط تكلفة الوحدة",valuationStatus:"حالة التقييم",movementCount:"عدد الحركات",valued:"مقيّم",unvalued:"دون تكلفة",negative:"رصيد سالب",zero:"صفر",newCount:"إنشاء جرد مخزني",countNumber:"رقم الجرد",systemQty:"رصيد النظام",countedQty:"الكمية الفعلية",variance:"الفرق",unitCost:"تكلفة الوحدة",addCountLine:"إضافة صنف للجرد",postCount:"ترحيل الجرد والتسوية",cancelCount:"إلغاء الجرد",cancelled:"ملغي",counting:"جارٍ الجرد",countPosted:"تم ترحيل الجرد والتسويات المحاسبية",noCountLines:"لا توجد أصناف في الجرد بعد.",saveLine:"حفظ الكمية",selectVariant:"اختر المقاس/اللون",notes:"ملاحظات",newTransfer:"إنشاء تحويل مخزني",totalItems:"أصناف لها أرصدة",units:"إجمالي الرصيد",low:"حركات مسجلة",search:"ابحث بالكود أو الاسم أو المخزن...",sku:"كود الصنف",item:"الصنف",warehouse:"المخزن",qty:"الرصيد",number:"رقم الحركة",date:"التاريخ",type:"نوع الحركة",source:"نوع المرجع",in:"وارد",out:"منصرف",transferNo:"رقم التحويل",from:"من مخزن",to:"إلى مخزن",quantity:"الكمية",status:"الحالة",saveDraft:"حفظ كمسودة",post:"ترحيل التحويل",posting:"جارٍ الترحيل...",postedSuccessfully:"تم ترحيل التحويل وتسجيل حركتي الصرف والإضافة.",cancel:"إلغاء",product:"الصنف",required:"أكمل البيانات وأدخل كمية أكبر من صفر.",sameWarehouse:"يجب اختيار مخزنين مختلفين.",draft:"مسودة",posted:"مرحل",empty:"لا توجد بيانات مطابقة.",saved:"تم حفظ التحويل كمسودة. لم تتغير أرصدة المخزون.",loading:"جارٍ تحميل بيانات المخزون...",noData:"لا توجد حركات مخزنية حتى الآن؛ لذلك الأرصدة الحالية صفر.",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",noPermission:"تعذر قراءة المخزون. تحقق من صلاحية عرض المخزون.",unit:"الوحدة",noProducts:"أضف أصنافاً أولاً قبل إنشاء تحويل.",barcodeScan:"امسح باركود الصنف أو المقاس/اللون ثم اضغط Enter",barcodeNotFound:"لم يتم العثور على صنف أو متغير بهذا الباركود.",variant:"المقاس / اللون",transferPostingPending:"ترحيل التحويلات متاح بعد إصلاح معالجة عمود الكمية المحسوبة."},
 en:{title:"Inventory & Stock Movements",subtitle:"Balances are calculated directly from the stock movement ledger",balances:"Stock Balances",movements:"Movement Ledger",transfers:"Warehouse Transfers",counts:"Stock Counts & Adjustments",valuation:"Inventory Valuation",fifo_aging:"FIFO Layers & Aging",layerDate:"Layer Date",ageDays:"Age (Days)",ageBucket:"Age Bucket",remainingQty:"Remaining Qty",inventoryValue:"Inventory Value",averageCost:"Average Unit Cost",valuationStatus:"Valuation Status",movementCount:"Movements",valued:"Valued",unvalued:"Unvalued",negative:"Negative",zero:"Zero",newCount:"New Stock Count",countNumber:"Count No.",systemQty:"System Qty",countedQty:"Counted Qty",variance:"Variance",unitCost:"Unit Cost",addCountLine:"Add Item to Count",postCount:"Post Count & Adjustments",cancelCount:"Cancel Count",cancelled:"Cancelled",counting:"Counting",countPosted:"Count and accounting adjustments posted",noCountLines:"No items have been added to this count yet.",saveLine:"Save Count",selectVariant:"Select Size/Color",notes:"Notes",newTransfer:"New Stock Transfer",totalItems:"Items with Balances",units:"Total On Hand",low:"Recorded Movements",search:"Search item code, name or warehouse...",sku:"Item Code",item:"Item",warehouse:"Warehouse",qty:"On Hand",number:"Movement No.",date:"Date",type:"Movement Type",source:"Reference Type",in:"Inbound",out:"Outbound",transferNo:"Transfer No.",from:"From Warehouse",to:"To Warehouse",quantity:"Quantity",status:"Status",saveDraft:"Save Draft",post:"Post Transfer",posting:"Posting...",postedSuccessfully:"Transfer posted with matching outbound and inbound movements.",cancel:"Cancel",product:"Item",required:"Complete the details and enter a quantity greater than zero.",sameWarehouse:"Choose two different warehouses.",draft:"Draft",posted:"Posted",empty:"No matching data.",saved:"Transfer saved as a draft. Stock balances were not changed.",loading:"Loading inventory data...",noData:"There are no stock movements yet; current balances are therefore zero.",notConfigured:"Database connection is not configured.",noPermission:"Unable to read inventory. Check inventory view permissions.",unit:"Unit",noProducts:"Add products before creating a transfer.",barcodeScan:"Scan item or size/color barcode and press Enter",barcodeNotFound:"No item or variant matches this barcode.",variant:"Size / Color",transferPostingPending:"Transfer posting is enabled after the generated quantity column fix."}
};
export default function InventoryPage({language}:{language:Language}){
 const ar=language==="ar",t=words[language];
 const [tab,setTab]=useState<Tab>("balances"),[query,setQuery]=useState(""),[dateRange,setDateRange]=useState({from:"",to:""}),[products,setProducts]=useState<Product[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[movements,setMovements]=useState<Movement[]>([]),[transfers,setTransfers]=useState<Transfer[]>([]);
 const [stockCounts,setStockCounts]=useState<StockCount[]>([]),[countLines,setCountLines]=useState<CountLine[]>([]),[variants,setVariants]=useState<Variant[]>([]),[valuationRows,setValuationRows]=useState<ValuationRow[]>([]),[fifoRows,setFifoRows]=useState<FifoRow[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP"),[movementSources,setMovementSources]=useState<Record<string,string>>({});
 const [selectedCountId,setSelectedCountId]=useState(""),[lineEdits,setLineEdits]=useState<Record<string,{quantity:string;unitCost:string;notes:string}>>({});
 const [showCount,setShowCount]=useState(false),[showAddCountLine,setShowAddCountLine]=useState(false);
 const [countDraft,setCountDraft]=useState({warehouse:"",notes:""}),[newCountLine,setNewCountLine]=useState({product:"",variant:"",unitCost:"0"});
 const [barcodeInput,setBarcodeInput]=useState("");
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[postingId,setPostingId]=useState(""),[show,setShow]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draft,setDraft]=useState({source:"",destination:"",product:"",variant:"",quantity:"",unitCode:"",conversion:"1"});
 async function load(){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [p,w,m,tr,sc,v,valuation,o,pReceipts,salesReturns,purchaseReturns,productionOrders,subcontractJobs,sourceDocs]=await Promise.all([
    supabase.from("products").select("id,sku,name_ar,name_en,base_unit,barcode").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),
    supabase.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),
    fetchAll(supabase.from("stock_movements").select("id,movement_date,movement_type,quantity_in,quantity_out,product_id,warehouse_id,unit_code,unit_cost,variant_id,source_document_id,purchase_receipt_id,purchase_return_id,sales_return_id,transfer_id,stock_count_id,production_order_id,production_receipt_id,subcontract_job_id,subcontract_job_receipt_id").eq("branch_id",scope.branchId).order("movement_date",{ascending:false}).order("id")),
    fetchAll(supabase.from("stock_transfers").select("id,transfer_number,transfer_date,source_warehouse_id,destination_warehouse_id,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false}).order("id")),
    fetchAll(supabase.from("stock_counts").select("id,count_number,count_date,warehouse_id,status,notes,journal_id").eq("branch_id",scope.branchId).order("created_at",{ascending:false}).order("id")),
    fetchAll(supabase.from("product_variants").select("id,product_id,size_code,color_code,barcode").order("id")),
    fetchAll(supabase.from("inventory_valuation").select("warehouse_id,warehouse_code,warehouse_name_ar,warehouse_name_en,product_id,sku,product_name_ar,product_name_en,variant_id,size_code,color_code,quantity_on_hand,inventory_value,average_unit_cost,movement_count,valuation_status").eq("branch_id",scope.branchId).order("sku")),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
     fetchAll(supabase.from("purchase_receipts").select("id,receipt_number").eq("branch_id",scope.branchId)),
     fetchAll(supabase.from("sales_returns").select("id,return_number").eq("branch_id",scope.branchId)),
     fetchAll(supabase.from("purchase_returns").select("id,return_number").eq("branch_id",scope.branchId)),
     fetchAll(supabase.from("production_orders").select("id,order_number").eq("branch_id",scope.branchId)),
     fetchAll(supabase.from("subcontract_jobs").select("id,job_number").eq("branch_id",scope.branchId)),
     fetchAll(supabase.from("documents").select("id,document_number,document_type").eq("branch_id",scope.branchId))
   ]);
   if(p.error)throw p.error;if(w.error)throw w.error;if(o.error)throw o.error;
   const productRows=p.data||[],productIds=productRows.map(x=>x.id);
   const unitResult=productIds.length?await supabase.from("product_units").select("id,product_id,unit_code,conversion_to_base,is_purchase_unit,is_sales_unit").in("product_id",productIds):{data:[],error:null};
   if(unitResult.error)throw unitResult.error;
   const unitMap=new Map<string,UnitMapping[]>();
   for(const unit of (unitResult.data||[]) as UnitMapping[]){const list=unitMap.get(unit.product_id)||[];list.push(unit);unitMap.set(unit.product_id,list);}
   const productRowsWithUnits=productRows.map(product=>({...product,units:unitMap.get(product.id)||[]})) as Product[];
   const transferIds=(tr||[]).map((x:any)=>x.id);
   const lineRows=transferIds.length?await fetchAll(supabase.from("stock_transfer_lines").select("transfer_id,product_id,variant_id,entered_quantity,unit_code").in("transfer_id",transferIds).order("id")):[];
   const countIds=(sc||[]).map((x:any)=>x.id);
   const countLineRows=countIds.length?await fetchAll(supabase.from("stock_count_lines").select("id,stock_count_id,product_id,variant_id,system_quantity,counted_quantity,variance_quantity,unit_cost,unit_code,notes").in("stock_count_id",countIds).order("id")):[];
   const fifoResult=await supabase.rpc("inventory_fifo_aging",{p_branch_id:scope.branchId,p_as_of_date:localDateString()});if(fifoResult.error)throw fifoResult.error;
   const sourceMap:Record<string,string>={};
    const numberById=(rows:any[],field:string)=>new Map(rows.map(row=>[row.id,String(row[field]||"")]));
    const receiptNumbers=numberById(pReceipts||[],"receipt_number"),salesReturnNumbers=numberById(salesReturns||[],"return_number"),purchaseReturnNumbers=numberById(purchaseReturns||[],"return_number"),productionNumbers=numberById(productionOrders||[],"order_number"),subcontractNumbers=numberById(subcontractJobs||[],"job_number"),documentNumbers=numberById(sourceDocs||[],"document_number");
    const transferNumbers=numberById(tr||[],"transfer_number"),countNumbers=numberById(sc||[],"count_number");
    for(const movement of (m||[]) as Movement[]){
     const label=(movement.source_document_id?documentNumbers.get(movement.source_document_id):undefined)
      ||(movement.purchase_receipt_id?receiptNumbers.get(movement.purchase_receipt_id):undefined)
      ||(movement.sales_return_id?salesReturnNumbers.get(movement.sales_return_id):undefined)
      ||(movement.purchase_return_id?purchaseReturnNumbers.get(movement.purchase_return_id):undefined)
      ||(movement.transfer_id?transferNumbers.get(movement.transfer_id):undefined)
      ||(movement.stock_count_id?countNumbers.get(movement.stock_count_id):undefined)
      ||(movement.production_order_id?productionNumbers.get(movement.production_order_id):undefined)
      ||(movement.subcontract_job_id?subcontractNumbers.get(movement.subcontract_job_id):undefined);
     if(label)sourceMap[movement.id]=label;
    }
    setMovementSources(sourceMap);
    setProducts(productRowsWithUnits);setWarehouses((w.data||[]) as Warehouse[]);setMovements((m||[]) as Movement[]);setVariants((v||[]) as Variant[]);setValuationRows((valuation||[]) as ValuationRow[]);setFifoRows((fifoResult.data||[]) as FifoRow[]);setBaseCurrency(o.data?.base_currency||"EGP");
   const productMap=new Map((p.data||[]).map(x=>[x.id,x]));const transferRows:Transfer[]=[];
   for(const header of tr||[]){const lines=lineRows.filter((x:any)=>x.transfer_id===header.id);for(const line of lines){if(productMap.has(line.product_id))transferRows.push({...header,...line});}}
   setTransfers(transferRows);setStockCounts((sc||[]) as StockCount[]);setCountLines((countLineRows||[]) as CountLine[]);
   setSelectedCountId(v=>v||(sc?.[0]?.id||""));
   setLineEdits(prev=>{const next={...prev};for(const line of countLineRows||[])if(!next[line.id])next[line.id]={quantity:line.counted_quantity===null?"":String(line.counted_quantity),unitCost:String(line.unit_cost||0),notes:line.notes||""};return next;});
   setDraft(v=>({...v,source:v.source||(w.data?.[0]?.id||""),destination:v.destination||(w.data?.[1]?.id||""),product:v.product||(p.data?.[0]?.id||"")}));
   setCountDraft(v=>({...v,warehouse:v.warehouse||(w.data?.[0]?.id||"")}));
   setNewCountLine(current=>({...current,product:current.product||(p.data?.find(x=>!(v||[]).some((variant:any)=>variant.product_id===x.id))?.id||"")}));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const productMap=useMemo(()=>new Map(products.map(p=>[p.id,p])),[products]),warehouseMap=useMemo(()=>new Map(warehouses.map(w=>[w.id,w])),[warehouses]),variantMap=useMemo(()=>new Map(variants.map(v=>[v.id,v])),[variants]);
 const balances=useMemo(()=>{
  const map=new Map<string,{product:Product;warehouse:Warehouse;quantity:number}>();
  for(const p of products)for(const w of warehouses)map.set(p.id+"|"+w.id,{product:p,warehouse:w,quantity:0});
  for(const m of movements){const key=m.product_id+"|"+m.warehouse_id;const row=map.get(key);if(row)row.quantity+=Number(m.quantity_in)-Number(m.quantity_out);}
  return [...map.values()].filter(x=>x.quantity!==0).sort((a,b)=>a.product.sku.localeCompare(b.product.sku));
 },[products,warehouses,movements]);
 const filteredBalances=balances.filter(x=>[x.product.sku,x.product.name_ar,x.product.name_en||"",x.warehouse.code,x.warehouse.name_ar,x.warehouse.name_en].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
 const filteredMoves=movements.filter(m=>(!dateRange.from||m.movement_date>=dateRange.from)&&(!dateRange.to||m.movement_date<=dateRange.to)&&(()=>{const p=productMap.get(m.product_id),w=warehouseMap.get(m.warehouse_id);const variant=m.variant_id?variantMap.get(m.variant_id):undefined;return [p?.sku||"",p?.name_ar||"",p?.name_en||"",w?.code||"",w?.name_ar||"",m.movement_type,movementSources[m.id]||"",variant?.size_code||"",variant?.color_code||""].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()));})());
 const filteredFifo=fifoRows.filter(x=>[x.sku,x.product_name_ar,x.product_name_en||"",x.warehouse_code,x.warehouse_name_ar,x.size_code||"",x.color_code||"",x.age_bucket].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
 const filteredValuations=valuationRows.filter(x=>[x.sku,x.product_name_ar,x.product_name_en||"",x.warehouse_code,x.warehouse_name_ar,x.size_code||"",x.color_code||"",x.valuation_status].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
 const filteredTransfers=transfers.filter(x=>(!dateRange.from||x.transfer_date>=dateRange.from)&&(!dateRange.to||x.transfer_date<=dateRange.to)&&(()=>{const p=productMap.get(x.product_id),s=warehouseMap.get(x.source_warehouse_id),d=warehouseMap.get(x.destination_warehouse_id);return [x.transfer_number,p?.sku||"",p?.name_ar||"",s?.name_ar||"",d?.name_ar||""].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()));})());
 const filteredCounts=stockCounts.filter(x=>(!dateRange.from||x.count_date>=dateRange.from)&&(!dateRange.to||x.count_date<=dateRange.to)&&(()=>{const w=warehouseMap.get(x.warehouse_id);return [x.count_number,w?.code||"",w?.name_ar||"",w?.name_en||"",x.status].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()));})());
 const total=balances.reduce((n,x)=>n+x.quantity,0);
 const totalInventoryValue=valuationRows.reduce((n,x)=>n+Number(x.inventory_value||0),0);
 const variantMap=useMemo(()=>new Map(variants.map(v=>[v.id,v])),[variants]);
 const activeCount=stockCounts.find(x=>x.id===selectedCountId);
 const activeCountLines=countLines.filter(x=>x.stock_count_id===selectedCountId);
 const selectedProductVariants=variants.filter(v=>v.product_id===newCountLine.product);
 function scanBarcode(){
  const code=barcodeInput.trim().toLocaleLowerCase();if(!code)return;
  const variant=variants.find(row=>(row.barcode||"").trim().toLocaleLowerCase()===code);
  const product=variant?products.find(row=>row.id===variant.product_id):products.find(row=>(row.barcode||"").trim().toLocaleLowerCase()===code);
  if(!product){setError(t.barcodeNotFound);return;}
  if(tab==="counts"&&showAddCountLine)setNewCountLine(v=>({...v,product:product.id,variant:variant?.id||""}));
  else setDraft(v=>({...v,product:product.id,variant:variant?.id||"",unitCode:product.base_unit,conversion:"1"}));
  setBarcodeInput("");setError("");
 }
 async function createCount(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!countDraft.warehouse)return;setSaving(true);setError("");setNotice("");
  try{const scope=await getErpScope();const date=localDateString();const number="SC-"+date.replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {data,error}=await supabase.rpc("create_stock_count_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_warehouse_id:countDraft.warehouse,p_count_number:number,p_count_date:date,p_notes:countDraft.notes||undefined});if(error)throw error;
   setSelectedCountId(data);setShowCount(false);setTab("counts");setNotice(t.counting);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function addCountLine(){
  if(!supabase||!selectedCountId||!newCountLine.product)return;setSaving(true);setError("");
  try{const {error}=await supabase.rpc("add_stock_count_line",{p_stock_count_id:selectedCountId,p_product_id:newCountLine.product,p_variant_id:newCountLine.variant||undefined,p_unit_cost:Number(newCountLine.unitCost)});if(error)throw error;
   setShowAddCountLine(false);setNewCountLine({product:"",variant:"",unitCost:"0"});await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveCountLine(line:CountLine){
  if(!supabase)return;const edit=lineEdits[line.id];if(!edit||edit.quantity.trim()==="")return;setSaving(true);setError("");
  try{const {error}=await supabase.rpc("update_stock_count_line",{p_line_id:line.id,p_counted_quantity:Number(edit.quantity),p_unit_cost:Number(edit.unitCost),p_notes:edit.notes||undefined});if(error)throw error;setNotice(t.saveLine);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function cancelCount(){
  if(!supabase||!selectedCountId)return;setSaving(true);setError("");
  try{const {error}=await supabase.rpc("cancel_stock_count",{p_stock_count_id:selectedCountId});if(error)throw error;setNotice(t.cancelled);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function postCount(){
  if(!supabase||!selectedCountId)return;setSaving(true);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_stock_count",{p_stock_count_id:selectedCountId});if(error)throw error;setNotice(t.countPosted);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function postTransfer(id:string){
  if(!stockTransferPostingEnabled){setError(t.transferPostingPending);return;}
  if(!supabase)return;
  setPostingId(id);setError("");setNotice("");
  try{
   const {error}=await supabase.rpc("post_stock_transfer",{p_transfer_id:id});
   if(error)throw error;
   setNotice(t.postedSuccessfully);await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setPostingId("");}
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const q=Number(draft.quantity);if(!draft.source||!draft.destination||!draft.product||!Number.isFinite(q)||q<=0){setError(t.required);return;}if(draft.source===draft.destination){setError(t.sameWarehouse);return;}if(!supabase)return;
  const product=productMap.get(draft.product);if(!product){setError(t.noProducts);return;}if(variants.some(v=>v.product_id===product.id)&&!draft.variant){setError(t.selectVariant);return;}setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();const number="TR-"+localDateString().replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const conversion=Number(draft.conversion)||1;if(!draft.unitCode||conversion<=0){setError(t.required);setSaving(false);return;}const payload={organization_id:scope.organizationId,branch_id:scope.branchId,transfer_number:number,transfer_date:localDateString(),source_warehouse_id:draft.source,destination_warehouse_id:draft.destination,status:"draft",stock_transfer_lines:[{product_id:product.id,variant_id:draft.variant||null,entered_quantity:q,unit_code:draft.unitCode||product.base_unit,conversion_to_base:conversion}]};
   const {error}=await supabase.from("stock_transfers").insert(payload as never);if(error)throw error;
   setShow(false);setDraft(v=>({...v,quantity:""}));setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 const name=(p:Product)=>ar?p.name_ar:(p.name_en||p.name_ar),warehouseName=(w:Warehouse)=>ar?w.name_ar:w.name_en;
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/></button><button hidden={tab==="valuation"||tab==="fifo_aging"} className="catalog-button primary" onClick={()=>{setError("");if(tab==="counts"){setCountDraft(v=>({...v,warehouse:v.warehouse||warehouses[0]?.id||""}));setShowCount(true);}else{const product=products[0];setDraft(v=>({...v,source:v.source||warehouses[0]?.id||"",destination:v.destination||warehouses[1]?.id||"",product:v.product||product?.id||"",unitCode:v.unitCode||product?.base_unit||"",conversion:v.conversion||"1"}));setShow(true);}}}><Plus size={16}/>{tab==="counts"?t.newCount:t.newTransfer}</button></div></div>
  <div className="catalog-summary"><article><span>{t.totalItems}</span><strong>{balances.length}</strong></article><article><span>{t.units}</span><strong>{total.toLocaleString(ar?"ar-EG":"en-US")}</strong></article><article><span>{t.low}</span><strong>{movements.length}</strong></article><article><span>{t.inventoryValue}</span><strong>{totalInventoryValue.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</strong></article></div>
  <div className="inventory-tabs">{(["balances","movements","transfers","counts","valuation","fifo_aging"] as Tab[]).map(v=><button key={v} className={tab===v?"selected":""} onClick={()=>setTab(v)}>{t[v]}</button>)}</div>
  {(tab==="movements"||tab==="transfers"||tab==="counts")&&<DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/>}\n  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap">
   {tab==="balances"&&<table><thead><tr><th>{t.sku}</th><th>{t.item}</th><th>{t.warehouse}</th><th>{t.qty}</th><th>{t.unit}</th></tr></thead><tbody>{filteredBalances.map(x=><tr key={x.product.id+x.warehouse.id}><td className="document-number">{x.product.sku}</td><td>{name(x.product)}</td><td>{warehouseName(x.warehouse)}</td><td>{x.quantity.toLocaleString(ar?"ar-EG":"en-US")}</td><td>{x.product.base_unit}</td></tr>)}</tbody></table>}
   {tab==="movements"&&<table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.item}</th><th>{t.variant}</th><th>{t.warehouse}</th><th>{t.type}</th><th>{ar?"المستند المصدر":"Source Document"}</th><th>{t.qty}</th><th>{t.unitCost}</th><th>{t.inventoryValue}</th></tr></thead><tbody>{filteredMoves.map(m=><tr key={m.id}><td className="document-number">{m.id.slice(0,8).toUpperCase()}</td><td>{formatDate(m.movement_date)}</td><td>{productMap.has(m.product_id)?name(productMap.get(m.product_id)!):"—"}</td><td>{m.variant_id&&variantMap.get(m.variant_id)?[variantMap.get(m.variant_id)?.size_code,variantMap.get(m.variant_id)?.color_code].filter(Boolean).join(" / "):"—"}</td><td>{warehouseMap.has(m.warehouse_id)?warehouseName(warehouseMap.get(m.warehouse_id)!):"—"}</td><td>{Number(m.quantity_in)>0?<span className="stock-pill"><ArrowDownLeft size={13}/>{t.in}</span>:<span className="stock-pill out"><ArrowUpRight size={13}/>{t.out}</span>}</td><td className="document-number">{movementSources[m.id]||"—"}</td><td>{(Number(m.quantity_in)||Number(m.quantity_out)).toLocaleString(ar?"ar-EG":"en-US")} {m.unit_code||""}</td><td>{Number(m.unit_cost||0).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:4})} {baseCurrency}</td><td>{((Number(m.quantity_in)||Number(m.quantity_out))*Number(m.unit_cost||0)).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</td></tr>)}</tbody></table>}
   {tab==="fifo_aging"&&<table><thead><tr><th>{t.sku}</th><th>{t.item}</th><th>{t.warehouse}</th><th>{t.variant}</th><th>{t.layerDate}</th><th>{t.ageDays}</th><th>{t.ageBucket}</th><th>{t.remainingQty}</th><th>{t.averageCost}</th><th>{t.inventoryValue}</th></tr></thead><tbody>{filteredFifo.map((x,i)=><tr key={x.warehouse_id+x.product_id+(x.variant_id||"")+x.layer_date+i}><td className="document-number">{x.sku}</td><td>{ar?x.product_name_ar:(x.product_name_en||x.product_name_ar)}</td><td>{ar?x.warehouse_name_ar:x.warehouse_name_en}</td><td>{[x.size_code,x.color_code].filter(Boolean).join(" / ")||"—"}</td><td>{formatDate(x.layer_date)}</td><td>{Number(x.age_days).toLocaleString(ar?"ar-EG":"en-US")}</td><td><span className="stock-pill">{x.age_bucket}</span></td><td>{Number(x.quantity_remaining).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(x.unit_cost).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:4})} {baseCurrency}</td><td>{Number(x.inventory_value).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</td></tr>)}</tbody></table>}
   {tab==="valuation"&&<table><thead><tr><th>{t.sku}</th><th>{t.item}</th><th>{t.warehouse}</th><th>{t.variant}</th><th>{t.qty}</th><th>{t.averageCost}</th><th>{t.inventoryValue}</th><th>{t.valuationStatus}</th><th>{t.movementCount}</th></tr></thead><tbody>{filteredValuations.map(x=><tr key={x.warehouse_id+x.product_id+(x.variant_id||"")}><td className="document-number">{x.sku}</td><td>{ar?x.product_name_ar:(x.product_name_en||x.product_name_ar)}</td><td>{ar?x.warehouse_name_ar:x.warehouse_name_en}</td><td>{[x.size_code,x.color_code].filter(Boolean).join(" / ")||"—"}</td><td>{Number(x.quantity_on_hand).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(x.average_unit_cost).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:4})} {baseCurrency}</td><td>{Number(x.inventory_value).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</td><td><span className="stock-pill">{x.valuation_status==="valued"?t.valued:x.valuation_status==="unvalued"?t.unvalued:x.valuation_status==="negative"?t.negative:t.zero}</span></td><td>{Number(x.movement_count).toLocaleString(ar?"ar-EG":"en-US")}</td></tr>)}</tbody></table>}
   {tab==="counts"&&<div className="stock-count-workspace">
    <div className="stock-count-toolbar"><select value={selectedCountId} onChange={e=>setSelectedCountId(e.target.value)}><option value="">{t.countNumber}</option>{filteredCounts.map(x=><option key={x.id} value={x.id}>{x.count_number} · {x.count_date} · {x.status==="posted"?t.posted:x.status==="cancelled"?t.cancelled:t.counting}</option>)}</select>
     {activeCount&&<><span className="stock-pill">{activeCount.status==="posted"?t.posted:t.counting}</span>{activeCount.status==="counting"&&<><button className="catalog-button primary" onClick={()=>{setShowAddCountLine(v=>!v);setNewCountLine({product:products.find(p=>!variants.some(v=>v.product_id===p.id))?.id||products[0]?.id||"",variant:"",unitCost:"0"});}}><Plus size={14}/>{t.addCountLine}</button><button className="catalog-button primary" disabled={saving||!activeCountLines.length||activeCountLines.some(x=>x.counted_quantity===null)} onClick={()=>void postCount()}><CheckCircle2 size={14}/>{t.postCount}</button><button className="catalog-button" data-write-action="true" disabled={saving} onClick={()=>void cancelCount()}>{t.cancelCount}</button></>}</>}
    </div>
    {showAddCountLine&&activeCount?.status==="counting"&&<div className="stock-count-add-line"><label className="full">{t.barcodeScan}<input dir="ltr" value={barcodeInput} onChange={e=>setBarcodeInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();scanBarcode();}}} autoFocus/></label><label>{t.product}<select value={newCountLine.product} onChange={e=>setNewCountLine(v=>({...v,product:e.target.value,variant:""}))}><option value="">—</option>{products.filter(p=>p.id).map(p=><option key={p.id} value={p.id}>{p.sku} · {name(p)}</option>)}</select></label>
     {selectedProductVariants.length>0&&<label>{t.selectVariant}<select value={newCountLine.variant} onChange={e=>setNewCountLine(v=>({...v,variant:e.target.value}))}><option value="">—</option>{selectedProductVariants.map(v=><option key={v.id} value={v.id}>{[v.size_code,v.color_code,v.barcode].filter(Boolean).join(" / ")}</option>)}</select></label>}
     <label>{t.unitCost}<input type="number" min="0" step="0.0001" value={newCountLine.unitCost} onChange={e=>setNewCountLine(v=>({...v,unitCost:e.target.value}))}/></label>
     <button className="catalog-button primary" disabled={saving||!newCountLine.product||(selectedProductVariants.length>0&&!newCountLine.variant)} onClick={()=>void addCountLine()}><Plus size={14}/>{t.addCountLine}</button>
    </div>}
    {activeCount&&<div className="table-wrap"><table><thead><tr><th>{t.sku}</th><th>{t.item}</th><th>{t.selectVariant}</th><th>{t.systemQty}</th><th>{t.countedQty}</th><th>{t.variance}</th><th>{t.unitCost}</th><th>{t.notes}</th><th>{t.saveLine}</th></tr></thead><tbody>{activeCountLines.map(line=>{const p=productMap.get(line.product_id),v=line.variant_id?variantMap.get(line.variant_id):undefined,edit=lineEdits[line.id]||{quantity:"",unitCost:String(line.unit_cost),notes:line.notes||""};const variance=edit.quantity.trim()===""?null:Number(edit.quantity)-Number(line.system_quantity);return <tr key={line.id}><td className="document-number">{p?.sku||"—"}</td><td>{p?name(p):"—"}</td><td>{v?[v.size_code,v.color_code].filter(Boolean).join(" / "):"—"}</td><td>{Number(line.system_quantity).toLocaleString(ar?"ar-EG":"en-US")} {line.unit_code||""}</td><td><input type="number" min="0" step="0.0001" disabled={activeCount.status!=="counting"} value={edit.quantity} onChange={e=>setLineEdits(prev=>({...prev,[line.id]:{...edit,quantity:e.target.value}}))}/></td><td className={variance===null?"":variance<0?"negative-value":"positive-value"}>{variance===null?"—":variance.toLocaleString(ar?"ar-EG":"en-US")}</td><td><input type="number" min="0" step="0.0001" disabled={activeCount.status!=="counting"||Number(line.system_quantity)>0} value={edit.unitCost} onChange={e=>setLineEdits(prev=>({...prev,[line.id]:{...edit,unitCost:e.target.value}}))}/></td><td><input disabled={activeCount.status!=="counting"} value={edit.notes} onChange={e=>setLineEdits(prev=>({...prev,[line.id]:{...edit,notes:e.target.value}}))}/></td><td>{activeCount.status==="counting"?<button className="catalog-button primary" disabled={saving||edit.quantity.trim()===""} onClick={()=>void saveCountLine(line)}>{t.saveLine}</button>:<span className="stock-pill">{t.posted}</span>}</td></tr>;})}</tbody></table>{!activeCountLines.length&&<div className="empty-state">{t.noCountLines}</div>}</div>}
    {!activeCount&&<div className="empty-state">{t.empty}</div>}
   </div>}
   {tab==="transfers"&&!stockTransferPostingEnabled&&<p className="caption">{t.transferPostingPending}</p>}{tab==="transfers"&&<table><thead><tr><th>{t.transferNo}</th><th>{t.date}</th><th>{t.product}</th><th>{t.variant}</th><th>{t.from}</th><th>{t.to}</th><th>{t.quantity}</th><th>{t.status}</th><th>{t.post}</th></tr></thead><tbody>{filteredTransfers.map(x=><tr key={x.id}><td className="document-number">{x.transfer_number}</td><td>{x.transfer_date}</td><td>{productMap.has(x.product_id)?name(productMap.get(x.product_id)!):"—"}</td><td>{x.variant_id&&variantMap.get(x.variant_id)?[variantMap.get(x.variant_id)?.size_code,variantMap.get(x.variant_id)?.color_code].filter(Boolean).join(" / "):"—"}</td><td>{warehouseMap.has(x.source_warehouse_id)?warehouseName(warehouseMap.get(x.source_warehouse_id)!):"—"}</td><td>{warehouseMap.has(x.destination_warehouse_id)?warehouseName(warehouseMap.get(x.destination_warehouse_id)!):"—"}</td><td>{Number(x.entered_quantity).toLocaleString(ar?"ar-EG":"en-US")} {x.unit_code}</td><td><span className="stock-pill">{x.status==="draft"?t.draft:t.posted}</span></td><td>{x.status==="draft"?<button className="catalog-button primary" disabled={postingId===x.id||!stockTransferPostingEnabled} onClick={()=>void postTransfer(x.id)}><CheckCircle2 size={14}/>{postingId===x.id?t.posting:t.post}</button>:"—"}</td></tr>)}</tbody></table>}
   {loading&&<div className="empty-state">{t.loading}</div>}{!loading&&((tab==="balances"&&filteredBalances.length===0)||(tab==="movements"&&filteredMoves.length===0)||(tab==="transfers"&&filteredTransfers.length===0))&&<div className="empty-state">{tab==="balances"&&products.length>0&&movements.length===0?t.noData:t.empty}</div>}
  </div></div>
  {showCount&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowCount(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.newCount}</h2><button className="catalog-button" onClick={()=>setShowCount(false)}><X size={17}/></button></div><form onSubmit={createCount}><div className="catalog-form"><label className="full">{t.warehouse}<select value={countDraft.warehouse} onChange={e=>setCountDraft(v=>({...v,warehouse:e.target.value}))} required>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {warehouseName(w)}</option>)}</select></label><label className="full">{t.notes}<input value={countDraft.notes} onChange={e=>setCountDraft(v=>({...v,notes:e.target.value}))}/></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShowCount(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||!warehouses.length}>{saving?"…":t.newCount}</button></div></form></div></div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.newTransfer}</h2><button className="catalog-button" onClick={()=>setShow(false)}><X size={17}/></button></div><form onSubmit={submit}><div className="catalog-form">
   <label className="full">{t.barcodeScan}<input dir="ltr" value={barcodeInput} onChange={e=>setBarcodeInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();scanBarcode();}}} autoFocus/></label>
   <label>{t.from}<select value={draft.source} onChange={e=>setDraft({...draft,source:e.target.value})}>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {warehouseName(w)}</option>)}</select></label>
   <label>{t.to}<select value={draft.destination} onChange={e=>setDraft({...draft,destination:e.target.value})}>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {warehouseName(w)}</option>)}</select></label>
   <label>{t.product}<select value={draft.product} onChange={e=>{const product=products.find(p=>p.id===e.target.value);setDraft({...draft,product:e.target.value,variant:"",unitCode:product?.base_unit||"",conversion:"1"});}}>{products.map(p=><option key={p.id} value={p.id}>{p.sku} · {name(p)}</option>)}</select></label>{products.find(p=>p.id===draft.product)&&variants.some(v=>v.product_id===draft.product)&&<label>{t.variant}<select value={draft.variant} onChange={e=>setDraft({...draft,variant:e.target.value})}><option value="">—</option>{variants.filter(v=>v.product_id===draft.product).map(v=><option key={v.id} value={v.id}>{[v.size_code,v.color_code].filter(Boolean).join(" / ")}</option>)}</select></label>}
   <label>{t.unit}<select value={draft.unitCode} onChange={e=>{const product=products.find(p=>p.id===draft.product);const mapping=product?.units.find(unit=>unit.unit_code===e.target.value);setDraft({...draft,unitCode:e.target.value,conversion:String(mapping?.conversion_to_base||1)});}}>{(()=>{const product=products.find(p=>p.id===draft.product);return <><option value={product?.base_unit||""}>{product?.base_unit}</option>{product?.units.map(unit=><option key={unit.id} value={unit.unit_code}>{unit.unit_code} × {unit.conversion_to_base}</option>)}</>;})()}</select></label>
   <label>{t.quantity}<input type="number" min="0.0001" step="0.0001" value={draft.quantity} onChange={e=>setDraft({...draft,quantity:e.target.value})} required/></label>
  </div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving}><Plus size={15}/>{saving?"…":t.saveDraft}</button></div></form></div></div>}
 </section>;
}
