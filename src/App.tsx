import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import WorkspaceErrorBoundary from "./components/WorkspaceErrorBoundary";
import TableColumnPicker from "./components/TableColumnPicker";
import GlobalContainsFilter from "./components/GlobalContainsFilter";
import { ConfirmDialogHost } from "./lib/confirmDialog";
import NotificationBell from "./components/NotificationBell";
import type { Session } from "@supabase/supabase-js";
import {
  Banknote, Boxes, Calculator, ChartNoAxesCombined, Factory, History,
  LayoutDashboard, Settings, ShieldCheck, ShoppingBag, ShoppingCart,
  Users, UserRound, UserRoundCheck, LogOut, Menu, MoreHorizontal, Moon, Sun, ReceiptText, RefreshCw,
} from "lucide-react";
import { getInitialLanguage, translations, type Language, type TranslationKey } from "./i18n";
import { clearQueryCache, getOrLoadCached, invalidateQueryCache } from "./lib/queryCache";
import { clearReferencePreloadSchedule, preloadForNavigation, scheduleReferencePreload } from "./lib/referencePreload";
import { lazyPage } from "./lib/lazyPage";
const ProductsPage = lazyPage(() => import("./modules/products/ProductsPage"));
const WarehousesPage = lazyPage(() => import("./modules/warehouses/WarehousesPage"));
const InventoryPage = lazyPage(() => import("./modules/inventory/InventoryPage"));
const PartiesPage = lazyPage(() => import("./modules/parties/PartiesPage"));
const TradingPage = lazyPage(() => import("./modules/trading/TradingPage"));
const ProductionPage = lazyPage(() => import("./modules/production/ProductionPage"));
const ProductionStagesPage = lazyPage(() => import("./modules/production/ProductionStagesPage"));
const AccountingPage = lazyPage(() => import("./modules/accounting/AccountingPage"));
const TreasuryPage = lazyPage(() => import("./modules/treasury/TreasuryPage"));
import TooltipLayer from "./components/TooltipLayer";
const UsersPage = lazyPage(() => import("./modules/users/UsersPage"));
const HRPage = lazyPage(() => import("./modules/hr/HRPage"));
const CrmPage = lazyPage(() => import("./modules/crm/CrmPage"));
const SettingsPage = lazyPage(() => import("./modules/settings/SettingsPage"));
const ReportsPage = lazyPage(() => import("./modules/reports/ReportsPage"));
const MovementTimelinePage = lazyPage(() => import("./modules/reports/MovementTimelinePage"));
const DashboardPage = lazyPage(() => import("./modules/dashboard/DashboardPage"));
import AuthPage from "./modules/auth/AuthPage";
import PasswordUpdateModal from "./modules/auth/PasswordUpdateModal";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import { installWesternDigits } from "./lib/westernDigits";
import { clearErpScopeCache, getErpScope, primeErpScopeCache } from "./lib/erp";
import { subscribeToBranchRealtime } from "./lib/realtime";
import { setCreateIntent, takeCreateIntent } from "./lib/createIntent";
import { setDocumentIntent } from "./lib/documentIntent";
import type { ReportSourceTarget } from "./lib/reportSource";
import { DEFAULT_DASHBOARD_SHORTCUTS } from "./lib/dashboardShortcuts";
import { cacheBranding, companyBrandTitle, companyDisplayName, companyLogoSrc, getCachedBranding, type CompanyBranding } from "./lib/branding";

// One unified dashboard card catalog: top summary widgets and financial
// indicator cards share one ordered key list (Settings + dashboard order).
const DASHBOARD_WIDGET_CARD_KEYS = [
  "products","warehouses","parties","documents","salesInvoices","purchaseInvoices",
  "kAvgSale","kSalesCount","kPurCount","kAvgPur","kMargin","kNetCash","kWorking",
  "kProduced","kStockMovements","kCustomers","kSuppliers","kGrossMargin",
  "kCashBoxes","kMoves","kStockUnits",
];
const DASHBOARD_FINANCIAL_CARD_KEYS = [
  "overdueSales","overduePurchases","lowStock","openOrders","cash","bank","wallets",
  "inventoryValue","inventoryItems","revenue","net","cashIn","cashOut",
  "salesReturns","purchaseReturns","expenses","manufactured","receivables",
  "payables","foreignTotals",
];
const DASHBOARD_CARD_KEY_SET = new Set([...DASHBOARD_WIDGET_CARD_KEYS, ...DASHBOARD_FINANCIAL_CARD_KEYS]);
const DEFAULT_DASHBOARD_CARD_KEYS = [
  "products","warehouses","parties","documents","salesInvoices","purchaseInvoices",
  "overdueSales","overduePurchases","cash","bank","inventoryValue","net",
];
function sanitizeDashboardCardKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && DASHBOARD_CARD_KEY_SET.has(item) && !result.includes(item)) result.push(item);
  }
  return result;
}
function mergeLegacyDashboardCardKeys(widgetValue: unknown, financialValue: unknown): string[] | null {
  if (!Array.isArray(widgetValue) && !Array.isArray(financialValue)) return null;
  const merged = [
    ...(Array.isArray(widgetValue) ? sanitizeDashboardCardKeys(widgetValue) : []),
    ...(Array.isArray(financialValue) ? sanitizeDashboardCardKeys(financialValue) : []),
  ];
  if (!merged.includes("wallets")) merged.push("wallets");
  return merged.filter((key, index) => merged.indexOf(key) === index);
}

type BranchOption = { id:string; code:string; name_ar:string; name_en:string; organization_id?:string };

const ERP_MODAL_SELECTOR = '.catalog-modal,[role="dialog"],.barcode-camera-modal';
function visibleModalRoots(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(ERP_MODAL_SELECTOR)]
    .filter((el) => el.getClientRects().length > 0 && !el.parentElement?.closest(ERP_MODAL_SELECTOR));
}
function topVisibleModal(): HTMLElement | null {
  const roots = visibleModalRoots();
  return roots[roots.length - 1] || null;
}
function modalFocusables(root: HTMLElement): HTMLElement[] {
  const selector = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  return [...root.querySelectorAll<HTMLElement>(selector)]
    .filter((el) => el.getClientRects().length > 0 && el.getAttribute("aria-hidden") !== "true");
}
function closeTopModalByButton(): boolean {
  const top = topVisibleModal();
  if (!top) return false;
  const button = top.querySelector<HTMLButtonElement>('button[data-modal-close],button[aria-label="إغلاق"],button[aria-label="Close"]')
    || [...top.querySelectorAll("button")].find((b) => ["×","✕","إغلاق","Close","إلغاء","Cancel"].includes((b.textContent || "").trim()))
    || [...top.querySelectorAll("button")].find((b) => ["إلغاء","Cancel","Close","إغلاق"].includes((b.getAttribute("aria-label") || "").trim()));
  if (!button) return false;
  button.click();
  return true;
}

const navigation: { key: TranslationKey; icon: typeof LayoutDashboard }[] = [
  { key: "dashboard", icon: LayoutDashboard }, { key: "sales", icon: ShoppingCart },
  { key: "purchases", icon: ShoppingBag }, { key: "warehouses", icon: Boxes },
  { key: "manufacturing", icon: Factory }, { key: "parties", icon: Users },
  { key: "accounting", icon: Calculator }, { key: "treasury", icon: Banknote },
  { key: "vouchers", icon: ReceiptText },
  { key: "reports", icon: ChartNoAxesCombined }, { key: "timeline", icon: History }, { key: "crm", icon: UserRoundCheck }, { key: "hr", icon: UserRound }, { key: "users", icon: ShieldCheck },
  { key: "settings", icon: Settings },
];

/** Mount a hub panel on first visit, then preserve its form and filter state. */
function VisitedPanel({ active, children }: { active: boolean; children: ReactNode }) {
  const visited = useRef(false);
  if (active) visited.current = true;
  return visited.current ? <div hidden={!active}>{children}</div> : null;
}

function SessionSplash({ message, logoUrl, companyName }: { message: string; logoUrl: string; companyName: string }) {
  const hasDots = /(…|\.\.\.)$/.test(message);
  const baseText = hasDots ? message.replace(/(…|\.\.\.)$/, "") : message;
  return <main className="session-splash"><img src={logoUrl} alt={companyName} /><h1>{companyName}</h1><div className="session-splash-bar"><span /></div><p className="session-splash-msg">{baseText}{hasDots&&<span className="session-splash-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>}</p></main>;
}

export default function App() {
  const [language, setLanguage] = useState<Language>(getInitialLanguage);
  const requestedPage = new URLSearchParams(window.location.search).get("page") as TranslationKey | null;
  const initialPage = requestedPage && navigation.some(item=>item.key===requestedPage) ? requestedPage : "dashboard";
  const [active, setActive] = useState<TranslationKey>(initialPage);
  const [voucherInitialSide, setVoucherInitialSide] = useState<"receipt"|"payment">("receipt");
  const [voucherInitialId, setVoucherInitialId] = useState("");
  const [initialProductionOrderId, setInitialProductionOrderId] = useState("");
  const [initialSubcontractJobId, setInitialSubcontractJobId] = useState("");
  const [initialPayrollId, setInitialPayrollId] = useState("");
  // Dashboard shortcut overlay: the target page (and its create form) opens
  // over the dashboard; closing it returns to the dashboard untouched.
  const [shortcutOverlay, setShortcutOverlay] = useState<{ page: TranslationKey; action: string } | null>(null);
  const [workspaceTabs,setWorkspaceTabs]=useState<{id:number;page:TranslationKey}[]>([{id:1,page:initialPage}]);
  const [activeTabId,setActiveTabId]=useState(1);
  const workspaceTabSeqRef=useRef(1);
  const [exitConfirmOpen,setExitConfirmOpen]=useState(false);
  const [signOutConfirmOpen,setSignOutConfirmOpen]=useState(false);
  const activeRef=useRef(active);
  const leavingAppRef=useRef(false);
  const modalEntryCountRef=useRef(0);
  const modalPopConsumedRef=useRef(0);
  const modalSilentBackRef=useRef(0);
  const modalLastCountRef=useRef(0);
  const modalFocusStackRef=useRef<HTMLElement[]>([]);
  const lastOutsideFocusRef=useRef<HTMLElement|null>(null);
  const historySeededRef=useRef(false);
  // Boot phases for the startup splash + a console timing log ([boot] lines).
  // Purely diagnostic: naming the current phase lets a slow sign-in show
  // whether the wait is the local session, the branch grant, or module access.
  const bootStartedAtRef=useRef(performance.now());
  const bootLoggedRef=useRef(new Set<string>());
  const [bootPhase,setBootPhase]=useState<"session"|"branches"|"modules"|"ready">("session");
  function markBootPhase(phase:string){if(bootLoggedRef.current.has(phase))return;bootLoggedRef.current.add(phase);console.info(`[boot] ${phase}: ${Math.round(performance.now()-bootStartedAtRef.current)}ms`);}
  // Middle-click: open a NEW separate tab for that screen (current tab stays).
  function openPageInTab(key:TranslationKey){const id=++workspaceTabSeqRef.current;setWorkspaceTabs(tabs=>[...tabs,{id,page:key}]);setActiveTabId(id);setActive(key);if(activeRef.current!==key){activeRef.current=key;history.pushState({erpPage:key},"",`?page=${encodeURIComponent(key)}`);}}
  function activateWorkspaceTab(id:number,page:TranslationKey){setActiveTabId(id);setActive(page);if(activeRef.current!==page){activeRef.current=page;history.pushState({erpPage:page},"",`?page=${encodeURIComponent(page)}`);}}
  function closeWorkspaceTab(id:number){setWorkspaceTabs(tabs=>{const next=tabs.filter(tab=>tab.id!==id);if(!next.length)return tabs;if(id===activeTabId){const target=next[next.length-1];setActiveTabId(target.id);setActive(target.page);if(activeRef.current!==target.page){activeRef.current=target.page;history.pushState({erpPage:target.page},"",`?page=${encodeURIComponent(target.page)}`);}}return next;});}
  // Left-click navigation: the active tab itself changes screen (renames in place).
  function navigatePage(key:TranslationKey){setWorkspaceTabs(tabs=>tabs.map(tab=>tab.id===activeTabId?{...tab,page:key}:tab));setActive(key);if(activeRef.current!==key){activeRef.current=key;history.pushState({erpPage:key},"",`?page=${encodeURIComponent(key)}`);}}
  function openReportSource(target:ReportSourceTarget){
    setShortcutOverlay(null);
    switch(target.kind){
      case "sales_invoice": setDocumentIntent({id:target.id,type:"sales_invoice"});navigatePage("sales");break;
      case "purchase_invoice": setDocumentIntent({id:target.id,type:"purchase_invoice"});navigatePage("purchases");break;
      case "sales_return": setDocumentIntent({id:target.id,type:"sales_return"});navigatePage("sales");break;
      case "purchase_return": setDocumentIntent({id:target.id,type:"purchase_return"});navigatePage("purchases");break;
      case "cash_document": setVoucherInitialId(target.id);navigatePage("vouchers");break;
      case "production_order": setInitialProductionOrderId(target.id);setProductionTab("inHouse");navigatePage("manufacturing");break;
      case "subcontract_job": setInitialSubcontractJobId(target.id);setProductionTab("subcontracting");navigatePage("manufacturing");break;
      case "payroll_period": setInitialPayrollId(target.id);navigatePage("hr");break;
    }
  }
  // Touch equivalent of middle-click: long-press a nav item to open that
  // screen in a NEW separate tab (the current tab keeps its own screen).
  const tabLongPressTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const tabLongPressFiredRef=useRef(false);
  function startTabLongPress(key:TranslationKey){cancelTabLongPress();tabLongPressFiredRef.current=false;tabLongPressTimerRef.current=setTimeout(()=>{tabLongPressFiredRef.current=true;navigator.vibrate?.(30);openPageInTab(key);},550);}
  function cancelTabLongPress(){if(tabLongPressTimerRef.current){clearTimeout(tabLongPressTimerRef.current);tabLongPressTimerRef.current=null;}}
  function consumeTabLongPress():boolean{if(tabLongPressFiredRef.current){tabLongPressFiredRef.current=false;return true;}return false;}
  // On mobile the tab strip scrolls horizontally: keep the active tab visible.
  useEffect(()=>{if(!window.matchMedia("(max-width: 760px)").matches)return;document.querySelector(".workspace-tab.active")?.scrollIntoView({behavior:"smooth",inline:"center",block:"nearest"});},[activeTabId,workspaceTabs]);
  useEffect(()=>{activeRef.current=active;},[active]);
  // Browser/Android back walks the in-app page history first. Pressing back
  // while already on the home (dashboard) screen asks for exit confirmation
  // instead of dropping out of the app. A seed dashboard entry sits below
  // the start page so the at-home back press is intercepted by popstate.
  useEffect(()=>{
    if(!historySeededRef.current){
      historySeededRef.current=true;
      history.replaceState({erpPage:initialPage},"",`?page=${encodeURIComponent(initialPage)}`);
      history.pushState({erpSeed:true,erpPage:"dashboard"},"",`?page=dashboard`);
      history.pushState({erpPage:initialPage},"",`?page=${encodeURIComponent(initialPage)}`);
    }
    const onPop=(event:PopStateEvent)=>{
      if(leavingAppRef.current)return;
      const state=event.state as {erpPage?:string;erpSeed?:boolean;erpModal?:boolean}|null;
      if(modalSilentBackRef.current>0){ modalSilentBackRef.current-=1; return; }
      if(modalEntryCountRef.current>0&&closeTopModalByButton()){ modalEntryCountRef.current-=1; modalPopConsumedRef.current+=1; return; }
      if(state?.erpModal){ return; }
      if(state?.erpSeed){
        const wasHome=activeRef.current==="dashboard";
        setActive("dashboard");
        setWorkspaceTabs(tabs=>tabs.map(tab=>tab.id===activeTabId?{...tab,page:"dashboard" as TranslationKey}:tab));
        history.pushState({erpPage:"dashboard"},"",`?page=dashboard`);
        if(wasHome)setExitConfirmOpen(true);
        return;
      }
      const requested=(state?.erpPage||new URLSearchParams(window.location.search).get("page")||"dashboard") as TranslationKey;
      const target=navigation.some(item=>item.key===requested)?requested:"dashboard";
      setActive(target);
      setWorkspaceTabs(tabs=>tabs.map(tab=>tab.id===activeTabId?{...tab,page:target}:tab));
    };
    window.addEventListener("popstate",onPop);
    return ()=>window.removeEventListener("popstate",onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  // Floating windows share the browser history: opening one pushes an entry,
  // so one back press closes only the topmost window (one step) instead of
  // leaving the page. Closing a window by hand consumes its entry silently.
  useEffect(()=>{
    const roots=visibleModalRoots;
    let scheduled=false,raf=0;
    const sync=()=>{ scheduled=false; const count=roots().length; const last=modalLastCountRef.current;
      if(count>last){
        const add=count-last;
        const top=roots()[count-1];
        for(let i=0;i<add;i++){
          const active=document.activeElement as HTMLElement|null;
          const opener=active&&top&&!top.contains(active)?active:(modalFocusStackRef.current.length===0?lastOutsideFocusRef.current:active);
          modalFocusStackRef.current.push(opener||document.body);
          history.pushState({erpModal:true},"",window.location.href); modalEntryCountRef.current+=1;
        }
        if(top) requestAnimationFrame(()=>{ if(!top.contains(document.activeElement)) modalFocusables(top)[0]?.focus(); });
      }
      else if(count<last){
        const remove=last-count;
        const previous=modalFocusStackRef.current[modalFocusStackRef.current.length-remove]||null;
        for(let i=0;i<remove;i++) modalFocusStackRef.current.pop();
        const top=count>0?roots()[count-1]:null;
        const restoreFocus=()=>{
          if(top){ if(previous?.isConnected&&top.contains(previous)) previous.focus(); else if(!top.contains(document.activeElement)) modalFocusables(top)[0]?.focus(); }
          else if(previous?.isConnected) previous.focus();
        };
        let steps=remove; if(modalPopConsumedRef.current>0){ const used=Math.min(steps,modalPopConsumedRef.current); modalPopConsumedRef.current-=used; steps-=used; } for(let i=0;i<steps;i++){ if(modalEntryCountRef.current>0){ modalEntryCountRef.current-=1; modalSilentBackRef.current+=1; history.back(); } }
        window.setTimeout(restoreFocus,80); }
      modalLastCountRef.current=count; };
    const queue=()=>{ if(!scheduled){ scheduled=true; raf=requestAnimationFrame(sync); } };
    const modalSelector='.catalog-modal,[role="dialog"],.barcode-camera-modal';
    const touchesModal=(node:Node)=>node instanceof Element&&(node.matches(modalSelector)||!!node.querySelector(modalSelector));
    // Only modal-related DOM changes need a history sync: running roots() (which
    // forces layout through getClientRects) on every table/text mutation made
    // the whole app janky while typing or rendering large registers.
    const observer=new MutationObserver(records=>{
      for(const record of records){
        if(record.type==="attributes"){
          if(record.target instanceof Element&&(record.target.matches(modalSelector)||!!record.target.querySelector(modalSelector))){queue();return;}
          continue;
        }
        for(const node of [...record.addedNodes,...record.removedNodes]) if(touchesModal(node)){queue();return;}
      }
    });
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["class","style","hidden"]});
    queue();
    return ()=>{ observer.disconnect(); cancelAnimationFrame(raf); };
  },[]);
  useEffect(()=>{
    const onFocusIn=(event:FocusEvent)=>{
      const target=event.target as HTMLElement|null;
      if(target&&!target.closest(ERP_MODAL_SELECTOR)) lastOutsideFocusRef.current=target;
    };
    document.addEventListener("focusin",onFocusIn);
    return ()=>document.removeEventListener("focusin",onFocusIn);
  },[]);
  // Escape closes the topmost window and Tab stays inside it, so keyboard
  // users follow the same path as the back button and touch users.
  useEffect(()=>{
    const onKeyDown=(event:KeyboardEvent)=>{
      const top=topVisibleModal();
      if(!top)return;
      if(event.key==="Escape"){
        if(event.defaultPrevented)return;
        if([...document.querySelectorAll('[role="listbox"]')].some((el) => el.getClientRects().length > 0))return;
        if(closeTopModalByButton())event.preventDefault();
        return;
      }
      if(event.key!=="Tab")return;
      const items=modalFocusables(top);
      if(!items.length)return;
      const first=items[0],last=items[items.length-1],active=document.activeElement as HTMLElement|null;
      if(!active||!top.contains(active)){event.preventDefault();first.focus();return;}
      if(event.shiftKey&&active===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&active===last){event.preventDefault();first.focus();}
    };
    window.addEventListener("keydown",onKeyDown);
    return ()=>window.removeEventListener("keydown",onKeyDown);
  },[]);
  function confirmExitApp(){
    setExitConfirmOpen(false);
    leavingAppRef.current=true;
    history.go(-2);
    window.setTimeout(()=>{if(leavingAppRef.current)window.location.href="about:blank";},450);
  }
  function confirmSignOutApp(){
    setSignOutConfirmOpen(false);
    void supabase?.auth.signOut();
  }
  // Mobile register cards (same approach as the MSFactory app): copy each
  // table header into its cells as data-label so the ≤760px card layout can
  // show labeled "field: value" rows with no sideways scrolling. Applies to
  // every VISIBLE table in the app (registers, dashboard, treasury, modals,
  // quality, settings) so no table is left to sideways-scroll or clip on
  // phones. Warmed pages stay mounted under `hidden` containers: their
  // tables are skipped here (the hidden-attribute observer below relabels
  // them the moment they become visible) instead of rescanning every cell
  // of every hidden page on each keystroke. Explicit data-labels (document
  // detail lines) are preserved. The same pass labels bare tfoot amount
  // cells from their header column ("الإجمالي: 1,652,339 ج.م" instead of a
  // row of unlabeled numbers) and flags empty body/footer cells so phones
  // hide them instead of printing an orphan "الإجراءات" label.
  useEffect(()=>{
    const labelTables=(only?:Set<HTMLTableElement>)=>{
      const tables=only?[...only]:[...document.querySelectorAll<HTMLTableElement>("#root table")];
      tables.forEach(table=>{
        if(table.closest("[hidden]")||table.getClientRects().length===0)return;
        const heads=[...table.querySelectorAll<HTMLElement>("thead th")].map(th=>(th.innerText||"").replace(/[↑↓▲▼↕↔]/g,"").replace(/\s+/g," ").trim());
        if(!heads.length)return;
        const syncCell=(el:HTMLTableCellElement,label:string,isFooter:boolean)=>{
          if(el.colSpan>1)return;
          // Authored data-labels (document detail lines) are preserved. Labels
          // injected by this pass are refreshed (and cleared when the header
          // goes empty/actions) so dynamic-header tables never keep a previous
          // column's label after React reuses the cell.
          if(el.dataset.label&&el.dataset.labelSource!=="injector")return;
          const own=(el.textContent||"").trim();
          const empty=!own&&!el.querySelector("button,a,input,select,textarea");
          if(empty){delete el.dataset.label;delete el.dataset.labelSource;el.dataset.mobileEmpty="true";return;}
          delete el.dataset.mobileEmpty;
          // Footer cells whose own text already starts with "الإجمالي/Total"
          // are self-describing; only bare amount cells take the column header.
          if(isFooter&&/^(الإجمالي|إجمالي|Total|المجموع)/i.test(own)){delete el.dataset.label;delete el.dataset.labelSource;return;}
          if(label&&!/^(إجراءات|actions)$/i.test(label)){el.dataset.label=label;el.dataset.labelSource="injector";}
          else{delete el.dataset.label;delete el.dataset.labelSource;}
        };
        table.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach(tr=>{
          [...tr.children].forEach((cell,i)=>syncCell(cell as HTMLTableCellElement,heads[i]||"",false));
        });
        table.querySelectorAll<HTMLTableRowElement>("tfoot tr").forEach(tr=>{
          [...tr.children].forEach((cell,i)=>syncCell(cell as HTMLTableCellElement,heads[i]||"",true));
        });
      });
    };
    let timer=0;
    let pendingTables=new Set<HTMLTableElement>();
    const schedule=(tables:Set<HTMLTableElement>)=>{
      if(document.hidden)return;
      tables.forEach(table=>pendingTables.add(table));
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>{const batch=pendingTables;pendingTables=new Set();labelTables(batch);},120);
    };
    labelTables();
    // Relabel only the tables touched by a mutation instead of rescanning every
    // visible table on each keystroke/render.
    const observer=new MutationObserver(records=>{
      const affected=new Set<HTMLTableElement>();
      const addTable=(node:Node|null)=>{if(node instanceof Element){const table=node.matches("table")?node:node.closest("table");if(table)affected.add(table as HTMLTableElement);}};
      for(const record of records){
        if(record.type==="attributes"){
          addTable(record.target);
          if(record.target instanceof Element)record.target.querySelectorAll("table").forEach(t=>affected.add(t));
          continue;
        }
        record.addedNodes.forEach(node=>{
          if(!(node instanceof Element))return;
          const table=node.matches("table")?node:(node.querySelector("table")||node.closest("table"));
          if(table)affected.add(table as HTMLTableElement);
        });
        record.removedNodes.forEach(addTable);
        addTable(record.target);
      }
      if(affected.size)schedule(affected);
    });
    observer.observe(document.getElementById("root")||document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});
    return ()=>{window.clearTimeout(timer);observer.disconnect();};
  },[active]);
  const [warehouseTab, setWarehouseTab] = useState<"warehouses"|"products"|"inventory">("warehouses");
  // Manufacturing opens on the subcontracting workspace by default: that is
  // where the daily outsourced jobs live. Owners without the subcontracting
  // permission fall back to in-house below so the tab is never blank.
  const [productionTab, setProductionTab] = useState<"inHouse"|"subcontracting"|"externalStages"|"quality">("subcontracting");
  const [sidebarOpen, setSidebarOpen] = useState(() => { const mode=localStorage.getItem("ms-factory-sidebar-mode"); return mode ? mode !== "hidden" : window.matchMedia("(min-width: 761px)").matches; });
  const [mobileDrawerOpen,setMobileDrawerOpen]=useState(false);
  const [isMobileViewport,setIsMobileViewport]=useState(()=>window.matchMedia("(max-width: 760px)").matches);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem("ms-factory-sidebar-mode") === "collapsed");
  useEffect(()=>{localStorage.setItem("ms-factory-sidebar-mode",!sidebarOpen?"hidden":sidebarCollapsed?"collapsed":"fixed");},[sidebarOpen,sidebarCollapsed]);
  useEffect(()=>{const media=window.matchMedia("(max-width: 760px)");const closeDrawer=()=>{if(!media.matches)setMobileDrawerOpen(false);};media.addEventListener("change",closeDrawer);return()=>media.removeEventListener("change",closeDrawer);},[]);
  useEffect(()=>{const media=window.matchMedia("(max-width: 760px)");const syncViewport=()=>setIsMobileViewport(media.matches);syncViewport();media.addEventListener("change",syncViewport);return()=>media.removeEventListener("change",syncViewport);},[]);
  useEffect(()=>{if(!mobileDrawerOpen)return;const onKeyDown=(event:KeyboardEvent)=>{if(event.key==="Escape")setMobileDrawerOpen(false);};document.addEventListener("keydown",onKeyDown);return()=>document.removeEventListener("keydown",onKeyDown);},[mobileDrawerOpen]);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("ms-factory-theme") === "dark");
  const [compactLayout, setCompactLayout] = useState(() => {
    const compact = localStorage.getItem("ms-factory-density") !== "comfortable";
    document.documentElement.dataset.density = compact ? "compact" : "comfortable";
    return compact;
  });
  const [bottomCount, setBottomCount] = useState<3|4|5|6>(() => {
    const n=Number(localStorage.getItem("ms-factory-bottom-count")||4);
    return ([3,4,5,6].includes(n)?n:4) as 3|4|5|6;
  });
  const [bottomKeys, setBottomKeys] = useState<TranslationKey[]>(() => {
    try { const v=JSON.parse(localStorage.getItem("ms-factory-bottom-keys")||"[]"); return Array.isArray(v)?v:[]; } catch { return []; }
  });
  const [dashboardCardKeys,setDashboardCardKeys] = useState<string[]>(() => {
    try {
      const stored=localStorage.getItem("ms-factory-dashboard-cards");
      if(stored!==null){ const parsed=JSON.parse(stored); if(Array.isArray(parsed)) return sanitizeDashboardCardKeys(parsed); }
      const legacy=mergeLegacyDashboardCardKeys(
        JSON.parse(localStorage.getItem("ms-factory-dashboard-widgets")||"null"),
        JSON.parse(localStorage.getItem("ms-factory-dashboard-financials")||"null")
      );
      return legacy ?? [...DEFAULT_DASHBOARD_CARD_KEYS];
    } catch { return [...DEFAULT_DASHBOARD_CARD_KEYS]; }
  });
  const [dashboardChartKeys,setDashboardChartKeys] = useState<string[]>(() => {
    try { const v=JSON.parse(localStorage.getItem("ms-factory-dashboard-charts")||'["trend","comparison","typeDistribution","topCustomers","topProducts","production","subcontracting","topWarehouses","expenses","purchasesByWarehouse","topProductsQty","cashMovement","aging","purchasesByWarehouseType","alerts"]'); return Array.isArray(v)?v:[]; } catch { return ["trend","comparison","typeDistribution","topCustomers","topProducts","production","subcontracting","topWarehouses","expenses","purchasesByWarehouse","topProductsQty","cashMovement","aging","purchasesByWarehouseType","alerts"]; }
  });
  const [dashboardShortcutKeys,setDashboardShortcutKeys] = useState<string[]>(() => {
    try { const v=JSON.parse(localStorage.getItem("ms-factory-dashboard-shortcuts")||JSON.stringify(DEFAULT_DASHBOARD_SHORTCUTS)); return Array.isArray(v)?v:[...DEFAULT_DASHBOARD_SHORTCUTS]; } catch { return [...DEFAULT_DASHBOARD_SHORTCUTS]; }
  });
  const [navigationOrder, setNavigationOrder] = useState<TranslationKey[]>(() => {
    try { const v=JSON.parse(localStorage.getItem("ms-factory-navigation-order")||"[]"); return Array.isArray(v)?v:[]; } catch { return []; }
  });
  const [workflowVisibleKeys,setWorkflowVisibleKeys] = useState<string[]>(() => { try { const v=JSON.parse(localStorage.getItem("ms-factory-workflows-visible")||"null"); return Array.isArray(v)?v:["salesOrders","salesDeliveries","purchaseOrders","purchaseReceipts"]; } catch { return ["salesOrders","salesDeliveries","purchaseOrders","purchaseReceipts"]; } });
  const [navigationVisibleKeys, setNavigationVisibleKeys] = useState<TranslationKey[]|null>(() => {
    try { const raw=localStorage.getItem("ms-factory-navigation-visible"); return raw===null?null:JSON.parse(raw); } catch { return null; }
  });
  const [touchStart, setTouchStart] = useState<{x:number;y:number;action:"open"|"close"}|null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [preferencesLoadedFor, setPreferencesLoadedFor] = useState<string | null>(null);
  const [companyBranding,setCompanyBranding]=useState<CompanyBranding>(()=>getCachedBranding());
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [activeBranchId, setActiveBranchId] = useState(() => localStorage.getItem("ms-factory-active-branch") || "");
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [hasEnteredWorkspace, setHasEnteredWorkspace] = useState(false);
  const [accessState, setAccessState] = useState<"checking" | "allowed" | "pending" | "error">("checking");
  const [accessRetryNonce, setAccessRetryNonce] = useState(0);
  const [workspaceRefreshNonce, setWorkspaceRefreshNonce] = useState(0);
  const [allowedModules, setAllowedModules] = useState<string[]>([]);
  const [moduleAccessLevels, setModuleAccessLevels] = useState<Record<string,string>>({});
  const [showPasswordUpdate, setShowPasswordUpdate] = useState(false);
  const t = translations[language];
  const isArabic = language === "ar";
  const companyName = companyDisplayName(companyBranding, language);
  const brandTitle = companyBrandTitle(companyBranding, language);
  function applyBranding(patch: Partial<CompanyBranding>) {
    setCompanyBranding(cacheBranding(patch));
  }
  const sidebarMode = !sidebarOpen ? "hidden" : sidebarCollapsed ? "collapsed" : "fixed";
  const nextSidebarModeLabel = sidebarMode === "fixed" ? (isArabic ? "طي القائمة الجانبية" : "Collapse sidebar") : sidebarMode === "collapsed" ? (isArabic ? "إخفاء القائمة الجانبية" : "Hide sidebar") : (isArabic ? "فتح القائمة الجانبية وتثبيتها" : "Open and pin sidebar");
  function cycleDesktopSidebarMode(){
    if(sidebarMode === "fixed") setSidebarCollapsed(true);
    else if(sidebarMode === "collapsed"){ setSidebarOpen(false); setSidebarCollapsed(false); }
    else { setSidebarOpen(true); setSidebarCollapsed(false); }
  }
  const authorizedNavigation = navigation
    .filter(({key}) => key === "vouchers" ? allowedModules.includes("treasury") : key === "timeline" ? ["sales","purchases","treasury"].some(x=>allowedModules.includes(x)) : key === "warehouses" ? ["warehouses","products","inventory"].some(x=>allowedModules.includes(x)) : key === "manufacturing" ? ["production","subcontracting","quality"].some(x=>allowedModules.includes(x)) : allowedModules.includes(key))
    .sort((a,b) => {
      const ai=navigationOrder.indexOf(a.key), bi=navigationOrder.indexOf(b.key);
      return (ai<0?999:ai)-(bi<0?999:bi);
    });
  const visibleNavigation = authorizedNavigation.filter(({key})=>key==="settings"||navigationVisibleKeys===null||navigationVisibleKeys.includes(key));
  useEffect(()=>{if(accessState!=="allowed")return;const allowedKeys=new Set(authorizedNavigation.map(item=>item.key));const next=workspaceTabs.filter(tab=>allowedKeys.has(tab.page));if(next.length===workspaceTabs.length)return;const resolved=next.length?next:[{id:++workspaceTabSeqRef.current,page:(authorizedNavigation[0]?.key||"dashboard") as TranslationKey}];setWorkspaceTabs(resolved);if(!resolved.some(tab=>tab.id===activeTabId)){const target=resolved[resolved.length-1];setActiveTabId(target.id);setActive(target.page);activeRef.current=target.page;}},[accessState,allowedModules,authorizedNavigation,workspaceTabs,activeTabId]);
  // Keep the default manufacturing tab valid for the signed-in role.
  useEffect(()=>{
    if(accessState!=="allowed")return;
    const has=(m:string)=>allowedModules.includes(m);
    const valid=productionTab==="subcontracting"?has("subcontracting")
      :productionTab==="inHouse"?has("production")
      :productionTab==="externalStages"?(has("production")||has("subcontracting"))
      :has("quality");
    if(valid)return;
    setProductionTab(has("subcontracting")?"subcontracting":has("production")?"inHouse":"quality");
  },[accessState,allowedModules,productionTab]);
  // Workspaces are loaded LAZILY on first visit only (see openPageInTab +
  // workspace-tabs keep-alive below). Nothing is warmed, mounted, or prefetched
  // in the background at login: mounting every module after sign-in used to
  // fire ~100 database requests across all tables and download every JS chunk
  // before the user opened a single screen — the login slowness and data
  // consumption reported by the owner. A workspace keeps its state once
  // visited (workspaceTabs), so revisits stay instant without entry cost.
  // Once the workspace has opened, later permission re-checks (e.g. switching
  // branch) must not kick the user back to the full-screen loading gate.
  useEffect(()=>{if(accessState==="allowed")setHasEnteredWorkspace(true);},[accessState]);
  useEffect(()=>{if(!session)setHasEnteredWorkspace(false);},[session]);
  // No background chunk prefetch at login (see the lazy-workspace note above):
  // each module's JS downloads only when the user actually opens it.

  const shortcutCandidates = authorizedNavigation.filter(({key})=>key!=="settings");
  const selectedBottomKeys = bottomKeys.filter(key=>shortcutCandidates.some(item=>item.key===key)).slice(0,bottomCount);
  const effectiveBottomKeys = selectedBottomKeys.length ? selectedBottomKeys : shortcutCandidates.slice(0,bottomCount).map(item=>item.key);
  useEffect(()=>{ document.documentElement.dataset.theme=darkMode?"dark":"light"; localStorage.setItem("ms-factory-theme",darkMode?"dark":"light"); },[darkMode]);
  useEffect(()=>{ const density=compactLayout?"compact":"comfortable"; document.documentElement.dataset.density=density; localStorage.setItem("ms-factory-density",density); },[compactLayout]);
  useEffect(()=>{ document.documentElement.lang=language; document.documentElement.dir=isArabic?"rtl":"ltr"; },[language,isArabic]);

  // Let desktop users drag wide tables horizontally without interfering with
  // buttons, links, form controls, or native touch scrolling.
  useEffect(() => {
    let active: { element: HTMLElement; pointerId: number; startX: number; startY: number; startScrollLeft: number; moved: boolean } | null = null;
    let suppressClick = false;
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || !(event.target instanceof Element)) return;
      if (event.target.closest("button,a,input,select,textarea,label,[role='button'],[contenteditable='true']")) return;
      const element = event.target.closest<HTMLElement>(".table-wrap");
      if (!element || element.scrollWidth <= element.clientWidth + 2) return;
      active = { element, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startScrollLeft: element.scrollLeft, moved: false };
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!active || event.pointerId !== active.pointerId) return;
      const dx = event.clientX - active.startX;
      const dy = event.clientY - active.startY;
      if (!active.moved && Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        active.moved = true;
        active.element.classList.add("is-dragging");
      }
      if (active.moved) {
        event.preventDefault();
        active.element.scrollLeft = active.startScrollLeft - dx;
      }
    };
    const finishPointer = (event: PointerEvent) => {
      if (!active || event.pointerId !== active.pointerId) return;
      if (active.moved) {
        suppressClick = true;
        active.element.classList.remove("is-dragging");
        window.setTimeout(() => { suppressClick = false; }, 0);
      }
      active = null;
    };
    const onClickCapture = (event: MouseEvent) => {
      if (!suppressClick || !(event.target instanceof Element) || !event.target.closest(".table-wrap")) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointermove", onPointerMove, { passive: false });
    document.addEventListener("pointerup", finishPointer);
    document.addEventListener("pointercancel", finishPointer);
    document.addEventListener("click", onClickCapture, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", finishPointer);
      document.removeEventListener("pointercancel", finishPointer);
      document.removeEventListener("click", onClickCapture, true);
    };
  }, []);


  // Presentation preferences are scoped to the signed-in profile, not a browser.
  // A user-id guard prevents the previous user's state being written while a new
  // profile's preferences are still loading. The first save-effect run after a
  // load only establishes the sync baseline (no network write): re-saving the
  // just-loaded values on every login was a wasted write per entry.
  const prefsSyncBaselineRef = useRef<string | null>(null);
  const prefsServerRef = useRef<Record<string, unknown>>({});
  useEffect(() => {
    if (!session || !supabase) {
      setPreferencesLoadedFor(null);
      prefsSyncBaselineRef.current = null;
      prefsServerRef.current = {};
      return;
    }
    let alive = true;
    setPreferencesLoadedFor(null);
    prefsSyncBaselineRef.current = null;
    prefsServerRef.current = {};
    void (async () => {
      try {
        // Shared read with TableColumnPicker: one profiles.ui_preferences
        // request per login/session instead of one per consumer (and it
        // dedupes StrictMode's double effect). Profile prefs are keyed by the
        // authenticated user id, independent of branch/organization.
        const prefs = await getOrLoadCached<Record<string, unknown>>(`erp-preferences:${session.user.id}`, async () => {
          const result = await (supabase as any)
            .from("profiles")
            .select("ui_preferences")
            .eq("id", session.user.id)
            .maybeSingle();
          if (result.error) throw result.error;
          const value = result.data?.ui_preferences;
          return value && typeof value === "object" ? value as Record<string, unknown> : {};
        }, { ttlMs: 5 * 60 * 1000 });
        if (!alive) return;
        prefsServerRef.current = prefs;
        if (Array.isArray(prefs.bottomKeys)) setBottomKeys(prefs.bottomKeys);
        if ([3, 4, 5, 6].includes(Number(prefs.bottomCount))) setBottomCount(Number(prefs.bottomCount) as 3|4|5|6);
        if (Array.isArray(prefs.dashboardCardKeys)) setDashboardCardKeys(sanitizeDashboardCardKeys(prefs.dashboardCardKeys));
        else {
          const legacyCards = mergeLegacyDashboardCardKeys(prefs.dashboardWidgetKeys, prefs.dashboardFinancialKeys);
          if (legacyCards) setDashboardCardKeys(legacyCards);
        }
        if (Array.isArray(prefs.dashboardChartKeys)) setDashboardChartKeys(prefs.dashboardChartKeys);
        if (Array.isArray(prefs.dashboardShortcutKeys)) {
          const migrationKey = "ms-factory-shortcuts-subcontracting-v1";
          const stored = prefs.dashboardShortcutKeys;
          if (localStorage.getItem(migrationKey) !== "1" && !stored.includes("subcontractingOrder")) {
            setDashboardShortcutKeys([...stored, "subcontractingOrder"]);
            localStorage.setItem(migrationKey, "1");
          } else setDashboardShortcutKeys(stored);
        }
        if (Array.isArray(prefs.workflowVisibleKeys)) setWorkflowVisibleKeys(prefs.workflowVisibleKeys);
        if (Array.isArray(prefs.navigationOrder)) setNavigationOrder(prefs.navigationOrder);
        if (Array.isArray(prefs.navigationVisibleKeys)) setNavigationVisibleKeys(prefs.navigationVisibleKeys);
        if (prefs.language === "ar" || prefs.language === "en") {
          setLanguage(prefs.language);
          localStorage.setItem("ms-factory-language", prefs.language);
        }
        if (typeof prefs.darkMode === "boolean") setDarkMode(prefs.darkMode);
      } catch {
        /* transient preference read failure: keep defaults for this session */
      } finally {
        if (alive) setPreferencesLoadedFor(session.user.id);
      }
    })();
    return () => { alive = false; };
  }, [session?.user.id]);

  useEffect(() => {
    if (!session || !supabase || preferencesLoadedFor !== session.user.id) return;
    const ui_preferences = {
      bottomKeys, bottomCount, dashboardCardKeys, dashboardChartKeys, dashboardShortcutKeys,
      workflowVisibleKeys, navigationOrder, navigationVisibleKeys, language, darkMode,
    };
    localStorage.setItem("ms-factory-bottom-count", String(bottomCount));
    localStorage.setItem("ms-factory-bottom-keys", JSON.stringify(bottomKeys));
    localStorage.setItem("ms-factory-dashboard-cards", JSON.stringify(dashboardCardKeys));
    localStorage.setItem("ms-factory-dashboard-charts", JSON.stringify(dashboardChartKeys));
    localStorage.setItem("ms-factory-dashboard-shortcuts", JSON.stringify(dashboardShortcutKeys));
    localStorage.setItem("ms-factory-workflows-visible", JSON.stringify(workflowVisibleKeys));
    localStorage.setItem("ms-factory-navigation-order", JSON.stringify(navigationOrder));
    if (navigationVisibleKeys !== null) localStorage.setItem("ms-factory-navigation-visible", JSON.stringify(navigationVisibleKeys));
    const serialized = JSON.stringify(ui_preferences);
    if (prefsSyncBaselineRef.current === null) { prefsSyncBaselineRef.current = serialized; return; }
    if (prefsSyncBaselineRef.current === serialized) return;
    prefsSyncBaselineRef.current = serialized;
    void (async () => {
      try {
        // Merge over the preferences already read at login instead of
        // re-selecting the row before every save (one fewer round-trip per
        // toggle). Other preference writers only touch tableColumns; preserve
        // it from the latest known snapshot.
        const current = prefsServerRef.current;
        const merged = { ...current, ...ui_preferences, tableColumns: (current.tableColumns && typeof current.tableColumns === "object") ? current.tableColumns : {} } as Record<string, unknown>;
        const { error } = await (supabase as any).from("profiles").update({ ui_preferences: merged }).eq("id", session.user.id);
        if (error) window.dispatchEvent(new CustomEvent("ms-ui-preferences-sync-error"));
        else { prefsServerRef.current = merged; invalidateQueryCache(`erp-preferences:${session.user.id}`); }
      } catch {
        window.dispatchEvent(new CustomEvent("ms-ui-preferences-sync-error"));
      }
    })();
  }, [session?.user.id, preferencesLoadedFor, bottomKeys, bottomCount, dashboardCardKeys, dashboardChartKeys, dashboardShortcutKeys, workflowVisibleKeys, navigationOrder, navigationVisibleKeys, language, darkMode]);


  useEffect(() => installWesternDigits(document.body), []);
  useEffect(()=>{
    const handleLogoUpdate=(event:Event)=>applyBranding({ logoUrl: (event as CustomEvent<string>).detail || "" });
    const handleBrandingUpdate=(event:Event)=>applyBranding((event as CustomEvent<Partial<CompanyBranding>>).detail || {});
    window.addEventListener("ms-company-logo-updated",handleLogoUpdate);
    window.addEventListener("ms-company-branding-updated",handleBrandingUpdate);
    return ()=>{window.removeEventListener("ms-company-logo-updated",handleLogoUpdate);window.removeEventListener("ms-company-branding-updated",handleBrandingUpdate);};
  },[]);


  useEffect(() => {
    // No session (sign-in screen / splash): keep the cached branding from
    // Settings so the real company logo and name show immediately.
    if(!supabase||!session)return;
    let alive=true;
    void (async()=>{try{
      const scope=await getErpScope();
      // One cached organization banner row per organization: the effect also
      // reacts to auth refreshes/branch switches, and pages used to hit
      // organizations again on their own; the shared key keeps it to one read.
      const data=await getOrLoadCached<any>(`erp-org-branding:${scope.organizationId}`,async()=>{
        const result=await (supabase as any).from("organizations").select("logo_path,name_ar,name_en").eq("id",scope.organizationId).maybeSingle();
        if(result.error)throw result.error;
        return result.data;
      });
      if(!alive||!data)return;
      const url=data.logo_path?supabase.storage.from("ms-factory-branding").getPublicUrl(data.logo_path).data.publicUrl:"";
      applyBranding({ logoUrl: url, nameAr: data.name_ar || "", nameEn: data.name_en || "" });
    }catch{/* transient fetch failure: the cached Settings branding stays on screen */}})();
    return ()=>{alive=false;};
  },[session?.user.id,activeBranchId]);

  useEffect(()=>{
    const logoSrc=companyLogoSrc(companyBranding);
    let favicon=document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    if(!favicon){favicon=document.createElement("link");favicon.rel="icon";document.head.appendChild(favicon);}
    favicon.href=logoSrc;
    let apple=document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if(!apple){apple=document.createElement("link");apple.rel="apple-touch-icon";document.head.appendChild(apple);}
    apple.href=logoSrc;
    document.title=brandTitle;
    const appleTitle=document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    if(appleTitle)appleTitle.content=companyName;
  },[companyBranding,companyName,brandTitle]);



  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) { setSession(data.session); setAuthReady(true); markBootPhase("session-ready"); setBootPhase("branches"); }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") { clearQueryCache(); clearErpScopeCache(); clearReferencePreloadSchedule(); }
      if (event === "SIGNED_OUT") { bootLoggedRef.current.clear(); bootStartedAtRef.current=performance.now(); setBootPhase("session"); }
      else if (event === "SIGNED_IN") { markBootPhase("session-ready"); setBootPhase("branches"); }
      setSession(nextSession);
      setAuthReady(true);
      if (event === "PASSWORD_RECOVERY") setShowPasswordUpdate(true);
    });
    return () => { alive = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    const userId = session?.user.id;
    if (!supabase || !userId) {
      setAccessState("checking"); setBranches([]); setAllowedModules([]); setModuleAccessLevels({});
      return;
    }
    const client = supabase;
    let alive = true;
    setAccessState("checking");
    setBootPhase("branches");
    // Start the module-permission RPC for the stored branch while the account
    // and branch checks run, so the common path needs one fewer round trip.
    const preferredBranchId = localStorage.getItem("ms-factory-active-branch");
    const modulePrefetch = preferredBranchId
      ? Promise.resolve(client.rpc("get_my_module_access", { p_branch_id: preferredBranchId })).then(result => ({ data: result.data, error: result.error })).catch(() => ({ data: null, error: new Error("module access prefetch failed") }))
      : null;
    void Promise.all([
      client.from("profiles").select("is_active").eq("id", userId).maybeSingle(),
      client.from("user_roles").select("role_id").eq("user_id", userId),
      client.from("user_branch_access").select("branch_id,branches!user_branch_access_branch_id_fkey(id,code,name_ar,name_en,organization_id,is_active)").eq("user_id", userId).order("branch_id"),
    ]).then(async ([profileResult, roleResult, branchResult]) => {
      if (!alive) return;
      // If the embedded branch projection is rejected (relationship name or
      // schema drift), retry the plain grants query so sign-in still works.
      let branchAccessRows: any[] | null = branchResult.data as any[] | null;
      let branchQueryError = branchResult.error;
      if (branchQueryError) {
        const retry = await client.from("user_branch_access").select("branch_id").eq("user_id", userId).order("branch_id");
        if (!alive) return;
        if (retry.error) {
          setAllowedModules([]); setModuleAccessLevels({}); setBranches([]);
          setAccessState("error");
          return;
        }
        branchAccessRows = retry.data;
        branchQueryError = null;
      }
      const accessQueryError = profileResult.error || roleResult.error || branchQueryError;
      if (accessQueryError) {
        setAllowedModules([]); setModuleAccessLevels({}); setBranches([]);
        setAccessState("error");
        return;
      }
      const branchIds = (branchAccessRows || []).map(row => row.branch_id);
      if (!profileResult.data?.is_active || !(roleResult.data?.length ?? 0) || !branchIds.length) {
        setAllowedModules([]); setModuleAccessLevels({}); setBranches([]); setAccessState("pending"); return;
      }
      const embeddedBranches = (branchAccessRows || []).flatMap((row: any) => {
        const value = Array.isArray(row.branches) ? row.branches : row.branches ? [row.branches] : [];
        return value;
      }).filter((branch: any) => branch?.is_active) as BranchOption[];
      let availableBranches = embeddedBranches;
      if (!availableBranches.length) {
        const {data: branchRows, error: branchLookupError} = await client.from("branches")
          .select("id,code,name_ar,name_en,organization_id").in("id", branchIds).eq("is_active", true).order("code");
        if (!alive) return;
        if (branchLookupError) {
          setAllowedModules([]); setModuleAccessLevels({}); setBranches([]); setAccessState("error"); return;
        }
        availableBranches = (branchRows || []) as BranchOption[];
      }
      setBranches(availableBranches);
      const selectedBranchId = availableBranches.some(branch => branch.id === activeBranchId)
        ? activeBranchId : availableBranches[0]?.id;
      if (!selectedBranchId) {
        setAllowedModules([]); setModuleAccessLevels({}); setAccessState("pending"); return;
      }
      if (selectedBranchId !== activeBranchId) {
        localStorage.setItem("ms-factory-active-branch", selectedBranchId);
        setActiveBranchId(selectedBranchId);
      }
      // Seed the scope cache with the branch just validated above so the
      // first workspace load starts fetching screen data immediately instead
      // of repeating the grants + branch round-trips.
      const selectedBranchRow = availableBranches.find(branch => branch.id === selectedBranchId);
      if (selectedBranchRow?.organization_id) {
        primeErpScopeCache({ organizationId: selectedBranchRow.organization_id, branchId: selectedBranchId, userId });
      }
      setBootPhase("modules");
      let moduleRows: any[] | null = null;
      let moduleError: any = null;
      if (modulePrefetch && preferredBranchId === selectedBranchId) {
        const prefetched = await modulePrefetch;
        moduleRows = prefetched.data as any[] | null;
        moduleError = prefetched.error;
      }
      if (!moduleRows || moduleError) {
        const result = await client.rpc("get_my_module_access", {p_branch_id: selectedBranchId});
        moduleRows = result.data as any[] | null;
        moduleError = result.error;
      }
      if (!alive) return;
      if (moduleError) {
        setAllowedModules([]); setModuleAccessLevels({}); setAccessState("error"); return;
      }
      const moduleCodes = (moduleRows || []).map(row => row.module_code);
      setAllowedModules(moduleCodes);
      setModuleAccessLevels(Object.fromEntries((moduleRows || []).map(row => [row.module_code,row.access_level])));
      if (!moduleCodes.length) { setAccessState("pending"); return; }
      const nextActive:TranslationKey = moduleCodes.includes("dashboard") ? "dashboard"
        : moduleCodes.includes("sales") ? "sales"
        : moduleCodes.includes("purchases") ? "purchases"
        : ["warehouses","products","inventory"].some(code=>moduleCodes.includes(code)) ? "warehouses"
        : ["production","subcontracting","quality"].some(code=>moduleCodes.includes(code)) ? "manufacturing"
        : moduleCodes.includes("parties") ? "parties"
        : moduleCodes.includes("accounting") ? "accounting"
        : moduleCodes.includes("treasury") ? "treasury"
        : moduleCodes.includes("reports") ? "reports"
        : moduleCodes.includes("users") ? "users" : moduleCodes.includes("hr") ? "hr" : "settings";
      setActive(current => moduleCodes.includes(current) || (current==="vouchers"&&moduleCodes.includes("treasury")) || (current==="timeline"&&["sales","purchases","treasury"].some(code=>moduleCodes.includes(code))) || (current==="warehouses"&&["warehouses","products","inventory"].some(code=>moduleCodes.includes(code))) || (current==="manufacturing"&&["production","subcontracting","quality"].some(code=>moduleCodes.includes(code))) ? current : nextActive);
      if (moduleCodes.includes("warehouses")) setWarehouseTab("warehouses"); else if (moduleCodes.includes("products")) setWarehouseTab("products"); else if (moduleCodes.includes("inventory")) setWarehouseTab("inventory");
      if (moduleCodes.includes("quality") && !moduleCodes.includes("production") && !moduleCodes.includes("subcontracting")) setProductionTab("quality");
      else if (!moduleCodes.includes("production") && moduleCodes.includes("subcontracting")) setProductionTab("subcontracting");
      setAccessState("allowed");
      markBootPhase("permissions-ready"); setBootPhase("ready");
    });
    return () => { alive = false; };
    // Re-run only for a different signed-in user/branch, not for every
    // refreshed session object identity (onAuthStateChange re-emits the same
    // user, which previously re-ran the whole access check and grant queries).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id, activeBranchId, accessRetryNonce]);

  useEffect(() => {
    if (!supabase || !session || accessState !== "allowed" || !activeBranchId) return;
    return subscribeToBranchRealtime(supabase, activeBranchId, (status, error) => {
      window.dispatchEvent(new CustomEvent("ms-erp-realtime-status", { detail: { status, error: Boolean(error) } }));
    });
  }, [session?.user.id, activeBranchId, accessState]);

  // Post-login idle warming of REFERENCE cache entries only (never mounts a
  // workspace, never downloads transaction history): the scoped entries the
  // invoice/treasury/catalog pickers reuse are filled at idle so the first
  // visit to those screens skips their reference round trips. Nothing here
  // blocks first paint — scheduling happens after workspace entry, execution
  // is requestIdleCallback-gated and skipped on Save-Data/2G/3G connections.
  useEffect(()=>{
    if(accessState!=="allowed"||!session||!activeBranchId)return;
    const branch=branches.find(item=>item.id===activeBranchId);
    if(!branch?.organization_id)return;
    scheduleReferencePreload({userId:session.user.id,organizationId:branch.organization_id,branchId:activeBranchId});
  },[accessState,session?.user.id,activeBranchId,branches]);

  const activePermissionModule = active==="vouchers" ? "treasury" : active==="warehouses" ? (warehouseTab==="inventory"?"inventory":warehouseTab==="warehouses"?"warehouses":warehouseTab==="products"?"products":allowedModules.includes("products")?"products":"warehouses") : active==="manufacturing" ? (productionTab==="subcontracting"?"subcontracting":productionTab==="externalStages"?"externalStages":productionTab==="quality"?(moduleAccessLevels.quality?"quality":(moduleAccessLevels.production==="write"||!allowedModules.includes("subcontracting")?"production":"subcontracting")):"production") : active;
  const activeReadOnly = activePermissionModule==="externalStages" ? moduleAccessLevels.production!=="write"&&moduleAccessLevels.subcontracting!=="write" : moduleAccessLevels[activePermissionModule]==="read";
  function changeActiveBranch(branchId:string) {
    if(branchId===activeBranchId)return;
    // Keep the current shell/modules visible while the new branch permissions
    // load so switching branch never flashes the full-screen loading gate.
    setAccessState("checking");
    localStorage.setItem("ms-factory-active-branch", branchId);
    setActiveBranchId(branchId);
  }
  function moveNavigation(key:TranslationKey, direction:-1|1) {
    const keys=authorizedNavigation.map(item=>item.key);
    const index=keys.indexOf(key), target=index+direction;
    if(index<0||target<0||target>=keys.length)return;
    [keys[index],keys[target]]=[keys[target],keys[index]];
    setNavigationOrder(keys); localStorage.setItem("ms-factory-navigation-order",JSON.stringify(keys));
  }
  function toggleLanguage() {
    const next = isArabic ? "en" : "ar";
    localStorage.setItem("ms-factory-language", next);
    setLanguage(next);
  }
  const shortcutOverlayRef = useRef<HTMLDivElement>(null);
  function closeShortcutOverlay() {
    if (shortcutOverlay) takeCreateIntent(shortcutOverlay.action);
    setShortcutOverlay(null);
    clearQueryCache();
  }
  // Form shortcuts: when the creation modal closes (cancel or save), leave
  // the overlay entirely and return to the dashboard — never a blank page.
  useEffect(() => {
    if (!shortcutOverlay) return;
    const formActions = ["newPurchaseInvoice","newSalesInvoice","newReceiptVoucher","newPaymentVoucher","newTransfer","purchaseOrder","salesOrder","goodsReceipt","salesReturn","purchaseReturn","newProduct","productionOrder","subcontractingOrder","stockCount"];
    if (!formActions.includes(shortcutOverlay.action)) return;
    const root = shortcutOverlayRef.current;
    if (!root) return;
    let hadModal = !!root.querySelector(".modal-backdrop");
    const observer = new MutationObserver(() => {
      const hasModal = !!root.querySelector(".modal-backdrop");
      if (hadModal && !hasModal) closeShortcutOverlay();
      hadModal = hasModal;
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcutOverlay]);
  function renderShortcutOverlayPage() {
    if (!shortcutOverlay) return null;
    const loading = <div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>;
    switch (shortcutOverlay.page) {
      case "sales": return <TradingPage isActive language={language} kind="sales" workflowVisibleKeys={workflowVisibleKeys} canWrite={moduleAccessLevels.sales==="write"} canTreasuryView={!!moduleAccessLevels.treasury} canSettle={moduleAccessLevels.treasury==="write"}/>;
      case "purchases": return <TradingPage isActive language={language} kind="purchases" workflowVisibleKeys={workflowVisibleKeys} canWrite={moduleAccessLevels.purchases==="write"} canTreasuryView={!!moduleAccessLevels.treasury} canSettle={moduleAccessLevels.treasury==="write"}/>;
      case "vouchers": return <TreasuryPage key={voucherInitialSide} language={language} canWrite={moduleAccessLevels.treasury==="write"} vouchersOnly initialVoucherSide={voucherInitialSide} initialVoucherId={voucherInitialId} onVoucherOpened={()=>setVoucherInitialId("")} isActive/>;
      case "treasury": return <TreasuryPage language={language} canWrite={moduleAccessLevels.treasury==="write"} canSetup={moduleAccessLevels.settings==="write"} onOpenVouchers={()=>{setShortcutOverlay(null);navigatePage("vouchers");}} isActive/>;
      case "warehouses": return <section>
        <div className="inventory-tabs warehouse-hub-tabs">
          {(["products","inventory","warehouses"] as const).filter(k=>k==="warehouses"?allowedModules.includes("warehouses"):k==="products"?allowedModules.includes("products"):allowedModules.includes("inventory")).map(k=><button key={k} className={warehouseTab===k?"selected":""} onClick={()=>setWarehouseTab(k)}>{({warehouses:isArabic?"المخازن":"Warehouses",products:isArabic?"الأصناف":"Items",inventory:isArabic?"الحركات والأرصدة":"Movements & Balances"})[k]}</button>)}
        </div>
        <VisitedPanel active={warehouseTab==="warehouses"}><WorkspaceErrorBoundary title={isArabic?"المخازن":"Warehouses"} language={language}><Suspense fallback={loading}><WarehousesPage language={language} canWrite={moduleAccessLevels.warehouses==="write"} isActive={warehouseTab==="warehouses"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
        <VisitedPanel active={warehouseTab==="products"}><WorkspaceErrorBoundary title={isArabic?"الأصناف":"Items"} language={language}><Suspense fallback={loading}><ProductsPage language={language} canWrite={moduleAccessLevels.products==="write"} isActive={warehouseTab==="products"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
        <VisitedPanel active={warehouseTab==="inventory"}><WorkspaceErrorBoundary title={isArabic?"حركات المخزون":"Inventory"} language={language}><Suspense fallback={loading}><InventoryPage language={language} canWrite={moduleAccessLevels.inventory==="write"} isActive={warehouseTab==="inventory"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
      </section>;
      case "manufacturing": return <section>
        <div className="module-toolbar"><div><h2>{isArabic?"التصنيع":"Manufacturing"}</h2><p>{isArabic?"التصنيع الداخلي والتشغيل لدى الغير ومراحل التشغيل الخارجية":"In-house and outsourced manufacturing workflows"}</p></div></div>
        <div className="inventory-tabs"><>{allowedModules.includes("subcontracting")&&<button className={productionTab==="subcontracting"?"selected":""} onClick={()=>setProductionTab("subcontracting")}>{isArabic?"التصنيع لدى الغير":"Subcontracting"}</button>}{(allowedModules.includes("production")||allowedModules.includes("subcontracting"))&&<button className={productionTab==="externalStages"?"selected":""} onClick={()=>setProductionTab("externalStages")}>{isArabic?"مراحل التشغيل الخارجية":"External Operations"}</button>}{allowedModules.includes("production")&&<button className={productionTab==="inHouse"?"selected":""} onClick={()=>setProductionTab("inHouse")}>{isArabic?"التصنيع الداخلي":"In-house Manufacturing"}</button>}{allowedModules.includes("quality")&&<button className={productionTab==="quality"?"selected":""} onClick={()=>setProductionTab("quality")}>{isArabic?"الجودة وإعادة التشغيل":"Quality & Rework"}</button>}</></div>
        <VisitedPanel active={productionTab==="inHouse"}><WorkspaceErrorBoundary title={isArabic?"التصنيع الداخلي":"In-house manufacturing"} language={language}><Suspense fallback={loading}><ProductionPage language={language} kind="inHouse" canWrite={moduleAccessLevels.production==="write"} createOnly={shortcutOverlay?.action==="productionOrder"} isActive={productionTab==="inHouse"} initialOrderId={initialProductionOrderId} onOrderOpened={()=>setInitialProductionOrderId("")}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
        <VisitedPanel active={productionTab==="subcontracting"}><WorkspaceErrorBoundary title={isArabic?"التصنيع لدى الغير":"Subcontracting"} language={language}><Suspense fallback={loading}><ProductionPage language={language} kind="subcontracting" canWrite={moduleAccessLevels.subcontracting==="write"} compactLayout={compactLayout} isActive={productionTab==="subcontracting"} initialJobId={initialSubcontractJobId} onJobOpened={()=>setInitialSubcontractJobId("")}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
        <VisitedPanel active={productionTab==="externalStages"}><WorkspaceErrorBoundary title={isArabic?"مراحل التشغيل الخارجية":"External operations"} language={language}><Suspense fallback={loading}><ProductionStagesPage language={language} canWriteProduction={moduleAccessLevels.production==="write"} canWriteSubcontracting={moduleAccessLevels.subcontracting==="write"} isActive={productionTab==="externalStages"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
        <VisitedPanel active={productionTab==="quality"}><WorkspaceErrorBoundary title={isArabic?"الجودة وإعادة التشغيل":"Quality & rework"} language={language}><Suspense fallback={loading}><ProductionPage language={language} kind="quality" isActive={productionTab==="quality"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
      </section>;
      case "parties": return <PartiesPage language={language} canWrite={moduleAccessLevels.parties==="write"} isActive/>;
      case "reports": return <ReportsPage language={language} isActive onOpenSource={openReportSource}/>;
      case "timeline": return <MovementTimelinePage language={language} canSalesWrite={moduleAccessLevels.sales==="write"} canPurchasesWrite={moduleAccessLevels.purchases==="write"} canTreasuryWrite={moduleAccessLevels.treasury==="write"} isActive/>;
      default: return null;
    }
  }
  const signOutConfirmModal = signOutConfirmOpen ? <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSignOutConfirmOpen(false);}}><div className="catalog-modal" role="dialog" aria-modal="true" aria-label={isArabic?"تأكيد تسجيل الخروج":"Confirm sign out"}><h2>{isArabic?"هل تريد تسجيل الخروج؟":"Do you want to sign out?"}</h2><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setSignOutConfirmOpen(false)}>{isArabic?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button signout-button" onClick={confirmSignOutApp}>{isArabic?"تسجيل الخروج":"Sign out"}</button></div></div></div> : null;

  if (isSupabaseConfigured && !authReady) return <SessionSplash message={isArabic ? "جارٍ التحقق من جلسة الدخول…" : "Checking your session…"} logoUrl={companyLogoSrc(companyBranding)} companyName={brandTitle} />;
  if (isSupabaseConfigured && !session && supabase) return <AuthPage client={supabase} language={language} onLanguageChange={toggleLanguage} logoUrl={companyLogoSrc(companyBranding)} companyName={companyName} />;
  if (isSupabaseConfigured && session && accessState === "checking" && !hasEnteredWorkspace) return <SessionSplash message={isArabic ? (bootPhase==="modules" ? "جارٍ التحقق من صلاحيات الوحدات…" : bootPhase==="branches" ? "جارٍ التحقق من فروع الحساب وصلاحياته…" : "جارٍ التحقق من صلاحيات الحساب…") : (bootPhase==="modules" ? "Checking module permissions…" : bootPhase==="branches" ? "Checking account branches and permissions…" : "Checking account permissions…")} logoUrl={companyLogoSrc(companyBranding)} companyName={brandTitle} />;
  if (isSupabaseConfigured && session && accessState === "error") return <><main className="auth-screen" dir={isArabic ? "rtl" : "ltr"}><section className="auth-card"><img className="auth-card-logo" src={companyLogoSrc(companyBranding)} alt={companyName} /><h1>{brandTitle}</h1><h2>{isArabic ? "تعذر التحقق من صلاحيات الحساب" : "Unable to verify account permissions"}</h2><p>{isArabic ? "لم يتم فتح النظام حفاظاً على أمان البيانات. حدث خطأ أثناء قراءة صلاحيات الحساب أو الفرع. حاول مرة أخرى باستخدام زر إعادة المحاولة، أو سجّل الخروج ثم حاول مجدداً، وإذا استمرت المشكلة أبلغ مدير النظام." : "The system remains locked to protect your data. An error occurred while reading account or branch permissions. Try again with the retry button, or sign out and try again; contact the system administrator if the problem persists."}</p><button className="auth-submit" onClick={() => { setAccessState("checking"); setAccessRetryNonce(n => n + 1); }}>{isArabic ? "إعادة المحاولة" : "Retry"}</button><button className="auth-submit signout-button" onClick={() => setSignOutConfirmOpen(true)}>{isArabic ? "تسجيل الخروج" : "Sign out"}</button></section></main>{signOutConfirmModal}</>;
  if (isSupabaseConfigured && session && accessState === "pending") return <><main className="auth-screen" dir={isArabic ? "rtl" : "ltr"}><section className="auth-card"><img className="auth-card-logo" src={companyLogoSrc(companyBranding)} alt={companyName} /><h1>{brandTitle}</h1><h2>{isArabic ? "الحساب في انتظار اعتماد المدير" : "Account awaiting administrator approval"}</h2><p>{isArabic ? "تم تسجيل الدخول، لكن هذا الحساب لا يملك دوراً أو فرعاً مخصصاً بعد. تواصل مع مدير النظام لإسناد الصلاحيات." : "You are signed in, but this account has not been assigned a role or branch yet. Contact the system administrator to assign a role and branch."}</p><button className="auth-submit signout-button" onClick={() => setSignOutConfirmOpen(true)}>{isArabic ? "تسجيل الخروج" : "Sign out"}</button></section></main>{signOutConfirmModal}</>;

  return (
    <div className="app" dir={isArabic ? "rtl" : "ltr"} lang={language}>
      <TooltipLayer/>
      <header className="topbar">
        <div className="sidebar-menu-control"><button className="menu-toggle" data-mobile-drawer-toggle aria-expanded={isMobileViewport?mobileDrawerOpen:sidebarOpen} aria-controls="erp-sidebar" aria-label={isMobileViewport?(mobileDrawerOpen?(isArabic?"إغلاق القائمة الجانبية":"Close navigation"):(isArabic?"فتح القائمة الجانبية":"Open navigation")):nextSidebarModeLabel} title={isMobileViewport?(isArabic?"فتح أو إغلاق القائمة الجانبية":"Open or close navigation"):nextSidebarModeLabel} onClick={()=>{if(isMobileViewport){setMobileDrawerOpen(v=>!v);}else{cycleDesktopSidebarMode();}}}><Menu size={20}/></button></div>
        <div className="brand-mark"><img src={companyLogoSrc(companyBranding)} alt={companyName}/></div>
        <div className="brand-copy"><strong>{brandTitle}</strong><span>{t.subtitle}</span></div>
        {branches.length>1&&<label className="branch-selector-wrap"><span>{isArabic?"الفرع":"Branch"}</span><select className="branch-selector" value={activeBranchId} onChange={e=>changeActiveBranch(e.target.value)}>{branches.map(branch=><option key={branch.id} value={branch.id}>{isArabic?branch.name_ar:branch.name_en||branch.name_ar}</option>)}</select></label>}{branches.length===1&&<span className="branch-selector-wrap"><span>{isArabic?"الفرع":"Branch"}</span><strong>{isArabic?branches[0].name_ar:branches[0].name_en||branches[0].name_ar}</strong></span>}
        <div className="topbar-spacer" />
        {session && <NotificationBell
          key={`${activeBranchId}:${session.user.id}`}
          language={language}
          userId={session.user.id}
          organizationId={branches.find(branch => branch.id === activeBranchId)?.organization_id || ""}
          branchId={activeBranchId}
          canSend={moduleAccessLevels.users === "write" || moduleAccessLevels.settings === "write"}
          onNavigate={key => { if (navigation.some(item => item.key === key)) navigatePage(key); }}
        />}
        <button className="theme-toggle" aria-label={isArabic?"تحديث الصفحة الحالية":"Refresh current page"} title={isArabic?"تحديث الصفحة الحالية":"Refresh current page"} onClick={()=>{clearQueryCache();setWorkspaceRefreshNonce(n=>n+1);}}><RefreshCw size={20}/></button>
        <button className="theme-toggle" aria-label={darkMode?(isArabic?"الوضع الفاتح":"Light mode"):(isArabic?"الوضع الليلي":"Dark mode")} title={darkMode?(isArabic?"الوضع الفاتح":"Light mode"):(isArabic?"الوضع الليلي":"Dark mode")} onClick={()=>setDarkMode(v=>!v)}>{darkMode?<Sun size={20}/>:<Moon size={20}/>}</button>
      </header>

      <div className={`layout ${sidebarOpen?"sidebar-visible":"sidebar-hidden"} ${sidebarCollapsed?"sidebar-collapsed":""}`} onTouchStart={e => { if (!window.matchMedia("(max-width: 760px)").matches) return; const x=e.touches[0].clientX; const target=e.target; const startedInsideDrawer=target instanceof Element&&!!target.closest("#erp-sidebar"); if (mobileDrawerOpen&&startedInsideDrawer) setTouchStart({x,y:e.touches[0].clientY,action:"close"}); else if (!mobileDrawerOpen&&(isArabic?x>window.innerWidth-40:x<40)) setTouchStart({x,y:e.touches[0].clientY,action:"open"}); }} onTouchEnd={e => { if (!touchStart) return; const dx=e.changedTouches[0].clientX-touchStart.x; const dy=Math.abs(e.changedTouches[0].clientY-touchStart.y); const swiped=dy<Math.abs(dx)&&(touchStart.action==="open"?(isArabic?dx< -70:dx>70):(isArabic?dx>70:dx< -70)); if(swiped)setMobileDrawerOpen(touchStart.action==="open"); setTouchStart(null); }} onTouchCancel={()=>setTouchStart(null)}>
        {mobileDrawerOpen && <button className="sidebar-scrim" aria-label={isArabic?"إغلاق القائمة":"Close menu"} onClick={()=>setMobileDrawerOpen(false)}/>}
        <aside id="erp-sidebar" className={`sidebar ${mobileDrawerOpen?"mobile-open":""}`}>
          <div className="sidebar-caption">{isArabic ? "القائمة الرئيسية" : "MAIN MENU"}</div>
          <nav>{visibleNavigation.map(({key,icon:Icon})=><a key={key} data-navkey={key} href={`?page=${encodeURIComponent(key)}`} target="_blank" rel="noopener" title={t[key]} aria-label={t[key]} aria-current={active===key?"page":undefined} className={`nav-item ${active===key?"active":""}`} onMouseEnter={()=>preloadForNavigation(key)} onFocus={()=>preloadForNavigation(key)} onTouchStart={()=>startTabLongPress(key)} onTouchEnd={cancelTabLongPress} onTouchMove={cancelTabLongPress} onClick={e=>{if(e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();if(consumeTabLongPress())return;if(key==="warehouses")setWarehouseTab("warehouses");navigatePage(key);if(window.matchMedia("(max-width: 760px)").matches)setMobileDrawerOpen(false);}}} onAuxClick={e=>{if(e.button===1){e.preventDefault();openPageInTab(key);}}}><Icon size={20} strokeWidth={2.1}/><span>{t[key]}</span></a>)}</nav>
          
          {session&&<div className="sidebar-signout"><button className="nav-item signout-button" onClick={()=>setSignOutConfirmOpen(true)}><LogOut size={19}/><span>{isArabic?"تسجيل الخروج":"Sign out"}</span></button></div>}
        </aside>
        <main key={activeBranchId+":"+workspaceRefreshNonce} className="content" data-readonly={activeReadOnly?"true":"false"}><GlobalContainsFilter language={language} activePage={active}/><TableColumnPicker ar={isArabic}/>{activeReadOnly&&<div className="read-only-banner">{isArabic?"وضع القراءة فقط — يمكنك استعراض البيانات والبحث دون إجراء تعديلات":"Read-only mode — you can browse and search but cannot make changes"}</div>}
          {workspaceTabs.length>1&&<div className="workspace-tabs" role="tablist" aria-label={isArabic?"الصفحات المفتوحة":"Open pages"}>{workspaceTabs.map(tab=><div key={tab.id} className={`workspace-tab ${tab.id===activeTabId?"active":""}`}><button type="button" role="tab" aria-selected={tab.id===activeTabId} onMouseEnter={()=>preloadForNavigation(tab.page)} onFocus={()=>preloadForNavigation(tab.page)} onClick={()=>activateWorkspaceTab(tab.id,tab.page)}>{t[tab.page]}</button>{workspaceTabs.length>1&&<button type="button" className="workspace-tab-close" aria-label={isArabic?"إغلاق الصفحة":"Close page"} onClick={()=>closeWorkspaceTab(tab.id)}>×</button>}</div>)}</div>}
          <WorkspaceErrorBoundary title={isArabic?"مساحة العمل":"Workspace"} language={language}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تحميل الوحدة…":"Loading module…"}</span><span className="page-loading-bar"><i/></span></div>}>
          {(workspaceTabs.some(tab=>tab.page==="dashboard")||active==="dashboard")&&<div hidden={active!=="dashboard"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><DashboardPage isActive={active==="dashboard"} language={language} widgetKeys={dashboardCardKeys} chartKeys={dashboardChartKeys} shortcutKeys={dashboardShortcutKeys} financialKeys={dashboardCardKeys} canWriteSales={moduleAccessLevels.sales==="write"} canWritePurchases={moduleAccessLevels.purchases==="write"} onNavigate={(key,side,shortcutKey)=>{if(side)setVoucherInitialSide(side);if(key==="products")setWarehouseTab("products");else if(key==="warehouses")setWarehouseTab("warehouses");else if(key==="inventory")setWarehouseTab("inventory");if(shortcutKey){if(shortcutKey==="productionOrder"){setProductionTab("inHouse");void import("./modules/production/ProductionPage").catch(()=>undefined);void import("./modules/production/InternalProductionPage").catch(()=>undefined);}setCreateIntent(shortcutKey);setShortcutOverlay({page:(key==="products"||key==="inventory"||key==="warehouses")?"warehouses":key,action:shortcutKey});if(shortcutKey==="subcontractingOrder"){setProductionTab("subcontracting");void import("./modules/production/ProductionPage").catch(()=>undefined);void import("./modules/production/SubcontractingPage").catch(()=>undefined);}return;}if(key==="products"||key==="warehouses"||key==="inventory")navigatePage("warehouses");else navigatePage(key);}}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="purchases")||active==="purchases")&&<div hidden={active!=="purchases"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><TradingPage isActive={active==="purchases"} language={language} kind="purchases" workflowVisibleKeys={workflowVisibleKeys} canWrite={moduleAccessLevels.purchases==="write"} canTreasuryView={!!moduleAccessLevels.treasury} canSettle={moduleAccessLevels.treasury==="write"}/></Suspense></div>}
          
          {(workspaceTabs.some(tab=>tab.page==="warehouses")||active==="warehouses")&&<div hidden={active!=="warehouses"}><section>
            <div className="inventory-tabs warehouse-hub-tabs">
              {(["products","inventory","warehouses"] as const).filter(k=>k==="warehouses"?allowedModules.includes("warehouses"):k==="products"?allowedModules.includes("products"):allowedModules.includes("inventory")).map(k=><button key={k} className={warehouseTab===k?"selected":""} onClick={()=>setWarehouseTab(k)}>{({warehouses:isArabic?"المخازن":"Warehouses",products:isArabic?"الأصناف":"Items",inventory:isArabic?"الحركات والأرصدة":"Movements & Balances"})[k]}</button>)}
            </div>
            <VisitedPanel active={active==="warehouses"&&warehouseTab==="warehouses"}><WorkspaceErrorBoundary title={isArabic?"المخازن":"Warehouses"} language={language}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><WarehousesPage language={language} canWrite={moduleAccessLevels.warehouses==="write"} isActive={active==="warehouses"&&warehouseTab==="warehouses"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel><VisitedPanel active={active==="warehouses"&&warehouseTab==="products"}><WorkspaceErrorBoundary title={isArabic?"الأصناف":"Items"} language={language}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><ProductsPage language={language} canWrite={moduleAccessLevels.products==="write"} isActive={active==="warehouses"&&warehouseTab==="products"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel><VisitedPanel active={active==="warehouses"&&warehouseTab==="inventory"}><WorkspaceErrorBoundary title={isArabic?"حركات المخزون":"Inventory"} language={language}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><InventoryPage language={language} canWrite={moduleAccessLevels.inventory==="write"} isActive={active==="warehouses"&&warehouseTab==="inventory"}/></Suspense></WorkspaceErrorBoundary></VisitedPanel>
          </section></div>}
          {(workspaceTabs.some(tab=>tab.page==="manufacturing")||active==="manufacturing")&&<div hidden={active!=="manufacturing"}><section>
            <div className="module-toolbar"><div><h2>{isArabic?"التصنيع":"Manufacturing"}</h2><p>{isArabic?"التصنيع الداخلي والتشغيل لدى الغير ومراحل التشغيل الخارجية":"In-house and outsourced manufacturing workflows"}</p></div></div>
            <div className="inventory-tabs"><>{allowedModules.includes("subcontracting")&&<button className={productionTab==="subcontracting"?"selected":""} onClick={()=>setProductionTab("subcontracting")}>{isArabic?"التصنيع لدى الغير":"Subcontracting"}</button>}{(allowedModules.includes("production")||allowedModules.includes("subcontracting"))&&<button className={productionTab==="externalStages"?"selected":""} onClick={()=>setProductionTab("externalStages")}>{isArabic?"مراحل التشغيل الخارجية":"External Operations"}</button>}{allowedModules.includes("production")&&<button className={productionTab==="inHouse"?"selected":""} onClick={()=>setProductionTab("inHouse")}>{isArabic?"التصنيع الداخلي":"In-house Manufacturing"}</button>}{allowedModules.includes("quality")&&<button className={productionTab==="quality"?"selected":""} onClick={()=>setProductionTab("quality")}>{isArabic?"الجودة وإعادة التشغيل":"Quality & Rework"}</button>}</></div>
            <VisitedPanel active={active==="manufacturing"&&productionTab==="inHouse"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><ProductionPage language={language} kind="inHouse" canWrite={moduleAccessLevels.production==="write"} isActive={active==="manufacturing"&&productionTab==="inHouse"} initialOrderId={initialProductionOrderId} onOrderOpened={()=>setInitialProductionOrderId("")}/></Suspense></VisitedPanel><VisitedPanel active={active==="manufacturing"&&productionTab==="subcontracting"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><ProductionPage language={language} kind="subcontracting" canWrite={moduleAccessLevels.subcontracting==="write"} compactLayout={compactLayout} isActive={active==="manufacturing"&&productionTab==="subcontracting"} initialJobId={initialSubcontractJobId} onJobOpened={()=>setInitialSubcontractJobId("")}/></Suspense></VisitedPanel><VisitedPanel active={active==="manufacturing"&&productionTab==="externalStages"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><ProductionStagesPage language={language} canWriteProduction={moduleAccessLevels.production==="write"} canWriteSubcontracting={moduleAccessLevels.subcontracting==="write"} isActive={active==="manufacturing"&&productionTab==="externalStages"}/></Suspense></VisitedPanel><VisitedPanel active={active==="manufacturing"&&productionTab==="quality"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><ProductionPage language={language} kind="quality" isActive={active==="manufacturing"&&productionTab==="quality"}/></Suspense></VisitedPanel>
          </section></div>}
          {(workspaceTabs.some(tab=>tab.page==="sales")||active==="sales")&&<div hidden={active!=="sales"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><TradingPage isActive={active==="sales"} language={language} kind="sales" workflowVisibleKeys={workflowVisibleKeys} canWrite={moduleAccessLevels.sales==="write"} canTreasuryView={!!moduleAccessLevels.treasury} canSettle={moduleAccessLevels.treasury==="write"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="parties")||active==="parties")&&<div hidden={active!=="parties"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><PartiesPage language={language} canWrite={moduleAccessLevels.parties==="write"} isActive={active==="parties"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="accounting")||active==="accounting")&&<div hidden={active!=="accounting"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><AccountingPage language={language} canWrite={moduleAccessLevels.accounting==="write"} canManageSettings={moduleAccessLevels.settings==="write"} hideAccounts isActive={active==="accounting"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="treasury")||active==="treasury")&&<div hidden={active!=="treasury"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><TreasuryPage language={language} canWrite={moduleAccessLevels.treasury==="write"} canSetup={moduleAccessLevels.settings==="write"} onOpenVouchers={()=>navigatePage("vouchers")} isActive={active==="treasury"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="vouchers")||active==="vouchers")&&<div hidden={active!=="vouchers"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><TreasuryPage key={voucherInitialSide} language={language} canWrite={moduleAccessLevels.treasury==="write"} vouchersOnly initialVoucherSide={voucherInitialSide} initialVoucherId={voucherInitialId} onVoucherOpened={()=>setVoucherInitialId("")} isActive={active==="vouchers"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="hr")||active==="hr")&&<div hidden={active!=="hr"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><HRPage language={language} branchId={activeBranchId} canWrite={moduleAccessLevels.hr==="write"} canCreateUsers={moduleAccessLevels.users==="write"} canPostPayroll={moduleAccessLevels.hr==="write"&&moduleAccessLevels.accounting==="write"} canDisbursePayroll={moduleAccessLevels.hr==="write"&&moduleAccessLevels.treasury==="write"} canPostPayrollDisbursement={moduleAccessLevels.hr==="write"&&moduleAccessLevels.accounting==="write"&&moduleAccessLevels.treasury==="write"} isActive={active==="hr"} initialPayrollId={initialPayrollId} onPayrollOpened={()=>setInitialPayrollId("")}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="users")||active==="users")&&<div hidden={active!=="users"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><UsersPage language={language} canWrite={moduleAccessLevels.users==="write"} isActive={active==="users"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="settings")||active==="settings")&&<div hidden={active!=="settings"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><SettingsPage isActive={active==="settings"} canManageSettings={moduleAccessLevels.settings==="write"} canPreparePurchases={moduleAccessLevels.purchases==="write"} compactLayout={compactLayout} onCompactLayoutChange={setCompactLayout} language={language} onChangePassword={()=>setShowPasswordUpdate(true)} onChangeLanguage={toggleLanguage} bottomCount={bottomCount} onBottomCountChange={value=>{setBottomCount(value);localStorage.setItem("ms-factory-bottom-count",String(value));}} bottomKeys={effectiveBottomKeys} onBottomKeysChange={keys=>{setBottomKeys(keys);localStorage.setItem("ms-factory-bottom-keys",JSON.stringify(keys));}} navigationKeys={authorizedNavigation.map(item=>item.key)} navigationVisibleKeys={navigationVisibleKeys??authorizedNavigation.map(item=>item.key)} onNavigationVisibleKeysChange={keys=>{const next=keys as TranslationKey[];setNavigationVisibleKeys(next);localStorage.setItem("ms-factory-navigation-visible",JSON.stringify(next));}} onMoveNavigation={moveNavigation} onNavigationOrderChange={keys=>{const next=keys as TranslationKey[];setNavigationOrder(next);localStorage.setItem("ms-factory-navigation-order",JSON.stringify(next));}} dashboardCardKeys={dashboardCardKeys} onDashboardCardKeysChange={keys=>{setDashboardCardKeys(keys);localStorage.setItem("ms-factory-dashboard-cards",JSON.stringify(keys));}} dashboardChartKeys={dashboardChartKeys} onDashboardChartKeysChange={keys=>{setDashboardChartKeys(keys);localStorage.setItem("ms-factory-dashboard-charts",JSON.stringify(keys));}} dashboardShortcutKeys={dashboardShortcutKeys} onDashboardShortcutKeysChange={keys=>{setDashboardShortcutKeys(keys);localStorage.setItem("ms-factory-dashboard-shortcuts",JSON.stringify(keys));}} workflowVisibleKeys={workflowVisibleKeys} onWorkflowVisibleKeysChange={keys=>{setWorkflowVisibleKeys(keys);localStorage.setItem("ms-factory-workflows-visible",JSON.stringify(keys));}}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="crm")||active==="crm")&&<div hidden={active!=="crm"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><CrmPage language={language} canWrite={moduleAccessLevels.crm==="write"} isActive={active==="crm"}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="reports")||active==="reports")&&<div hidden={active!=="reports"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><ReportsPage language={language} isActive={active==="reports"} onOpenSource={openReportSource}/></Suspense></div>}
          {(workspaceTabs.some(tab=>tab.page==="timeline")||active==="timeline")&&<div hidden={active!=="timeline"}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}><MovementTimelinePage language={language} canSalesWrite={moduleAccessLevels.sales==="write"} canPurchasesWrite={moduleAccessLevels.purchases==="write"} canTreasuryWrite={moduleAccessLevels.treasury==="write"} isActive={active==="timeline"}/></Suspense></div>}
          </Suspense></WorkspaceErrorBoundary>
        </main>
      </div>
      <nav className="mobile-bottom-nav">
        {effectiveBottomKeys.map(key=>{const item=visibleNavigation.find(n=>n.key===key);if(!item)return null;const Icon=item.icon;return <button key={key} data-navkey={key} className={active===key?"active":""} onMouseEnter={()=>preloadForNavigation(key)} onFocus={()=>preloadForNavigation(key)} onTouchStart={()=>startTabLongPress(key)} onTouchEnd={cancelTabLongPress} onTouchMove={cancelTabLongPress} onClick={()=>{if(consumeTabLongPress())return;navigatePage(key);setMobileDrawerOpen(false);}}><Icon size={21} strokeWidth={2.05}/><span>{t[key]}</span></button>;})}
        <div className="bottom-more-wrap">
          <button className={mobileDrawerOpen?"active":""} aria-controls="erp-sidebar" aria-expanded={mobileDrawerOpen} onClick={()=>setMobileDrawerOpen(v=>!v)}><MoreHorizontal size={21}/><span>{isArabic?"مزيد":"More"}</span></button>
        </div>
      </nav>
      {shortcutOverlay&&<div ref={shortcutOverlayRef} className={`shortcut-overlay${["newPurchaseInvoice","newSalesInvoice","newReceiptVoucher","newPaymentVoucher","newTransfer","purchaseOrder","salesOrder","goodsReceipt","salesReturn","purchaseReturn","newProduct","productionOrder","subcontractingOrder","stockCount"].includes(shortcutOverlay.action)?" shortcut-overlay-form":""}`} role="dialog" aria-modal="true" aria-label={t[shortcutOverlay.page]}>{!["newPurchaseInvoice","newSalesInvoice","newReceiptVoucher","newPaymentVoucher","newTransfer","purchaseOrder","salesOrder","goodsReceipt","salesReturn","purchaseReturn","newProduct","productionOrder","subcontractingOrder","stockCount"].includes(shortcutOverlay.action)&&<div className="shortcut-overlay-head"><strong>{t[shortcutOverlay.page]}</strong><button type="button" className="catalog-button" onClick={closeShortcutOverlay} aria-label={isArabic?"إغلاق والعودة للوحة التحكم":"Close and return to dashboard"}>× {isArabic?"إغلاق":"Close"}</button></div>}<div className="shortcut-overlay-body"><WorkspaceErrorBoundary title={isArabic?"مساحة العمل":"Workspace"} language={language}><Suspense fallback={<div className="page-loading"><img src={companyLogoSrc(companyBranding)} alt=""/><span>{isArabic?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>}>{renderShortcutOverlayPage()}</Suspense></WorkspaceErrorBoundary></div></div>}
      {signOutConfirmModal}{exitConfirmOpen&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setExitConfirmOpen(false);}}><div className="catalog-modal" role="dialog" aria-modal="true" aria-label={isArabic?"تأكيد الخروج":"Confirm exit"}><h2>{isArabic?"الخروج من التطبيق؟":"Leave the app?"}</h2><p>{isArabic?"أنت الآن في الشاشة الرئيسية. هل تريد الخروج من نظام MS Factory؟":"You are on the home screen. Do you want to exit MS Factory?"}</p><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setExitConfirmOpen(false)}>{isArabic?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button signout-button" onClick={confirmExitApp}>{isArabic?"خروج":"Exit"}</button></div></div></div>}
      {showPasswordUpdate && supabase && session && <PasswordUpdateModal client={supabase} language={language} onClose={() => setShowPasswordUpdate(false)} />}
      <ConfirmDialogHost language={language} />
    </div>
  );
}
