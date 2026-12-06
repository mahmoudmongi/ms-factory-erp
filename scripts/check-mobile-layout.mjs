import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const mobile = readFileSync("src/mobile-ux-overrides.css", "utf8");
const base = readFileSync("src/styles.css", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const dialogPages = [
  "src/modules/trading/TradingPage.tsx",
  "src/modules/accounting/AccountingPage.tsx",
  "src/modules/treasury/TreasuryPage.tsx",
  "src/modules/hr/HRPage.tsx",
  "src/modules/parties/PartiesPage.tsx",
  "src/modules/inventory/InventoryPage.tsx",
  "src/modules/dashboard/DashboardPage.tsx",
  "src/modules/users/UsersPage.tsx",
  "src/modules/products/ProductsPage.tsx",
  "src/modules/warehouses/WarehousesPage.tsx",
].map(path => [path, readFileSync(path, "utf8")]);


assert.match(main, /import "\.\/styles\.css";\s*import "\.\/mobile-ux-overrides\.css";/, "Mobile overrides must load after base styles");
assert.ok(app.includes('localStorage.getItem("ms-factory-sidebar-mode")'),"Sidebar mode must persist between reloads");
assert.ok(app.includes("sidebar-mode-menu"),"Sidebar must expose explicit display modes");
assert.ok(app.includes("data-mobile-drawer-toggle")&&app.includes('setMobileDrawerOpen(v=>!v)'),"Top-bar menu button must toggle the independent mobile drawer");
assert.ok(app.includes("const [mobileDrawerOpen,setMobileDrawerOpen]=useState(false)"),"Mobile drawer state must not inherit desktop sidebar preferences");
assert.ok(app.includes('aria-expanded={window.matchMedia("(max-width: 760px)").matches?mobileDrawerOpen:sidebarMenuOpen}'),"Menu expanded state must reflect the active viewport behavior");
assert.ok(app.includes('id="erp-sidebar"')&&app.includes('aria-controls={window.matchMedia'),"Menu button must be associated with the active navigation surface");
assert.ok(app.includes('matches)setMobileDrawerOpen(false)'),"Selecting a navigation item must close the mobile drawer");
assert.ok(app.includes('event.key==="Escape"')&&app.includes('setMobileDrawerOpen(false)'),"Escape must close the mobile drawer");
assert.ok(app.includes("openPageInTab(key);setMobileDrawerOpen(false)"),"Bottom navigation must close the drawer after changing page");
assert.match(mobile,/width:min\(56vw,213px\)/,"Mobile drawer must be two-thirds of its previous width");
assert.match(mobile,/max-width:213px/,"Mobile drawer maximum width must also be two-thirds of the previous 320px cap");
assert.ok(app.includes("isArabic?x>window.innerWidth-40:x<40"),"Edge swipe must start within a 40px gesture zone on the correct side for the active language");
assert.ok(app.includes('touchStart.action==="open"?(isArabic?dx< -70:dx>70):(isArabic?dx>70:dx< -70)'),"Opening and closing swipe directions must respect RTL/LTR layout");
assert.ok(app.includes("dy<90")&&app.includes("setTouchStart(null)"),"Swipe must reject mostly vertical gestures and always clear its gesture state");
assert.ok(mobile.includes(".layout.sidebar-visible .sidebar:not(.mobile-open)")&&mobile.includes(".layout.sidebar-hidden .sidebar:not(.mobile-open)"),"Desktop sidebar visibility preference must not force the mobile drawer open");
assert.ok(app.includes("Keep sidebar open")&&app.includes("Collapse sidebar")&&app.includes("Hide sidebar"),"Sidebar must support pinned, collapsed and hidden modes");
assert.match(base, /\.sidebar-mode-menu\s*\{[^}]*position:\s*absolute/s, "Sidebar display choices must render as an anchored popover");
assert.match(base, /\.sidebar-mode-menu button:hover/, "Sidebar menu choices must have a visible hover state");
assert.match(base, /\.sidebar-collapsed \.sidebar \.nav-item span,/, "Collapsed desktop navigation must hide labels instead of clipping them");
assert.match(mobile, /\.topbar\.sidebar-options-open[\s\S]*?overflow:\s*visible/, "Mobile topbar must not clip the sidebar mode popover");
assert.ok(app.includes('id="sidebar-mode-menu"') && app.includes('aria-haspopup={window.matchMedia'), "Sidebar mode menu must expose accessible menu semantics");
assert.ok(app.includes('aria-label={isArabic?"التنقل الرئيسي":"Main navigation"}') && app.includes('aria-label={isArabic?"التنقل السريع":"Quick navigation"}'), "Primary and quick navigation must have accessible labels");
assert.ok(app.includes('document.addEventListener("pointerdown",onPointerDown)'), "Clicking outside the sidebar mode menu must dismiss it");\nassert.ok(app.includes('["ArrowDown","ArrowUp","Home","End"]') && app.includes('role="menuitem" autoFocus') && app.includes('querySelector<HTMLButtonElement>(".menu-toggle")?.focus()'), "Sidebar menu must support keyboard navigation and restore focus");
assert.ok(app.includes("syncNavigationMode") && app.includes("setSidebarMenuOpen(false)"), "Desktop sidebar options must close when entering mobile layout");
assert.match(base, /\.sidebar-mode-menu button \{[^}]*color:\s*#34435c/s, "Sidebar menu text must contrast with its light surface");
assert.match(base, /html\[data-theme="dark"\] \.sidebar-mode-menu button \{[^}]*color:\s*#dce4f1/s, "Sidebar menu text must remain readable in dark mode");
assert.doesNotMatch(base, /\.sidebar-mode-menu\{position:absolute;z-index:1200/, "Legacy inherited-color sidebar menu rules must be consolidated");

assert.match(base, /font-family:\s*"Segoe UI",\s*Tahoma,\s*Arial/, "Application must use a readable sans-serif UI font");
assert.match(mobile, /\.branch-selector-wrap \{[^}]*max-width:\s*116px/s, "Branch selector must shrink safely on narrow phones");
assert.match(mobile, /@media \(max-width:380px\)[\s\S]*?\.topbar-spacer \{ display:none; \}/, "Very narrow phones must use a compact header without clipped controls");


assert.ok(app.includes('href={`?page=${encodeURIComponent(key)}`} target="_blank"'),"Navigation items must expose a real new-tab URL");
assert.ok(app.includes("e.button===0")&&app.includes("openPageInTab(key)"),"Normal left click must stay inside the SPA");

assert.match(mobile, /grid-template-rows:\s*64px\s+minmax\(0,1fr\)\s+calc\(62px\s*\+\s*env\(safe-area-inset-bottom\)\)/, "Mobile shell must reserve a dedicated bottom-nav row");
assert.match(mobile, /\.mobile-bottom-nav\s*\{[^}]*position:\s*relative/s, "Bottom navigation must stay in document flow");
assert.match(mobile, /\.mobile-bottom-nav\s*\{[^}]*grid-row:\s*3/s, "Bottom navigation must occupy the third shell row");
assert.match(mobile, /\.content\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/s, "Content must fill and scroll within the reserved viewport row");
assert.match(mobile, /inset-block:\s*64px\s+calc\(62px\s*\+\s*env\(safe-area-inset-bottom\)\)/, "Sidebar drawer must stop above the bottom navigation");
assert.doesNotMatch(base, /\.mobile-bottom-nav\s*\{\s*position:\s*fixed/, "Legacy fixed bottom navigation must not be reintroduced");
assert.match(dashboard, /className="[^"]*line-chart"/, "Dashboard must include a line chart");
assert.match(dashboard, /className="[^"]*grouped-chart"/, "Dashboard must include grouped bars");
assert.match(dashboard, /className="donut-chart"/, "Dashboard must include a donut chart");
assert.match(dashboard, /className="ranking-chart"/, "Dashboard must include ranking bars");
assert.ok(dashboard.includes('baseValue=Number(line.line_total)*salesInfo.exchangeRate'), "Ranking totals must be normalized to the organization base currency");
assert.ok(dashboard.includes("baseCurrency"), "Ranking charts must identify the currency used");
assert.match(base, /html\[data-theme="dark"\][\s\S]*?\.auth-screen/, "Dark theme must cover authentication surfaces");
for (const [path, source] of dialogPages) {
  const dialogs = source.match(/<div\b[^>]*role="dialog"[^>]*>/g) || [];
  assert.ok(dialogs.every(tag => /aria-label=|aria-labelledby=/.test(tag)), `${path} dialogs must have accessible names`);
}


console.log("Mobile layout, navigation overlap, chart variety and dark-theme guards passed.");
