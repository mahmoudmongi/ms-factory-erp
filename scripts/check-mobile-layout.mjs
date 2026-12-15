import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const mobile = readFileSync("src/mobile-ux-overrides.css", "utf8");
const base = readFileSync("src/styles.css", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");

assert.match(main, /import "\.\/styles\.css";\s*import "\.\/mobile-ux-overrides\.css";/, "Mobile overrides must load after base styles");
assert.ok(app.includes('localStorage.getItem("ms-factory-sidebar-mode")'),"Sidebar mode must persist between reloads");
assert.ok(app.includes("cycleDesktopSidebarMode")&&!app.includes("sidebar-mode-menu"),"Desktop menu button must cycle pinned → collapsed → hidden directly (no popover menu)");
assert.ok(app.includes("data-mobile-drawer-toggle")&&app.includes('setMobileDrawerOpen(v=>!v)'),"Top-bar menu button must toggle the independent mobile drawer");
assert.ok(app.includes("const [mobileDrawerOpen,setMobileDrawerOpen]=useState(false)"),"Mobile drawer state must not inherit desktop sidebar preferences");
assert.ok(app.includes('aria-expanded={isMobileViewport?mobileDrawerOpen:sidebarOpen}'),"Menu expanded state must reflect the active viewport behavior");
assert.ok(app.includes('aria-controls="erp-sidebar"')&&app.includes('id="erp-sidebar"'),"Menu button must be associated with the sidebar drawer");
assert.ok(app.includes('matches)setMobileDrawerOpen(false)'),"Selecting a navigation item must close the mobile drawer");
assert.ok(app.includes('event.key==="Escape"')&&app.includes('setMobileDrawerOpen(false)'),"Escape must close the mobile drawer");
assert.ok(app.includes("navigatePage(key);setMobileDrawerOpen(false)"),"Bottom navigation must close the drawer after changing page");
assert.match(mobile,/width:min\(56vw,213px\)/,"Mobile drawer must be two-thirds of its previous width");
assert.match(mobile,/max-width:213px/,"Mobile drawer maximum width must also be two-thirds of the previous 320px cap");
assert.ok(app.includes("isArabic?x>window.innerWidth-40:x<40"),"Edge swipe must start within a 40px gesture zone on the correct side for the active language");
assert.ok(app.includes('touchStart.action==="open"?(isArabic?dx< -70:dx>70):(isArabic?dx>70:dx< -70)'),"Opening and closing swipe directions must respect RTL/LTR layout");
assert.ok(app.includes("dy<Math.abs(dx)")&&app.includes("setTouchStart(null)"),"Swipe must reject mostly vertical gestures (direction lock: vertical travel must not exceed horizontal) and always clear its gesture state");
assert.ok(mobile.includes(".layout.sidebar-visible .sidebar:not(.mobile-open)")&&mobile.includes(".layout.sidebar-hidden .sidebar:not(.mobile-open)"),"Desktop sidebar visibility preference must not force the mobile drawer open");
assert.ok(app.includes("Open and pin sidebar")&&app.includes("Collapse sidebar")&&app.includes("Hide sidebar"),"Sidebar must support pinned, collapsed and hidden modes");
assert.ok(app.includes('href={`?page=${encodeURIComponent(key)}`} target="_blank"'),"Navigation items must expose a real new-tab URL");
assert.ok(app.includes("onAuxClick")&&app.includes("e.button===1")&&app.includes('target="_blank"'),"Middle-clicking a sidebar item must open a workspace tab in the SPA while Ctrl/Cmd-click still uses the native new-tab anchor");
assert.ok(app.includes("e.button===0")&&app.includes("navigatePage(key)"),"Normal left click must stay inside the SPA without pinning a workspace tab (middle-click pins)");

assert.match(mobile, /grid-template-rows:\s*64px\s+minmax\(0,1fr\)\s+calc\(62px\s*\+\s*env\(safe-area-inset-bottom\)\)/, "Mobile shell must reserve a dedicated bottom-nav row");

assert.match(base, /@media \(min-width: 761px\)[\s\S]*?\.app \{[\s\S]*?height: 100dvh;[\s\S]*?overflow: hidden;/, "Desktop shell must constrain the viewport without clipping page content");
assert.match(base, /@media \(min-width: 761px\)[\s\S]*?\.content \{[\s\S]*?overflow-y: auto;/, "Desktop workspace must provide a vertical scroll area");
assert.match(base, /@media \(min-width: 761px\)[\s\S]*?\.sidebar \{[\s\S]*?overflow-y: auto;/, "Long navigation must remain scrollable");
assert.match(base, /@media \(min-width: 761px\)[\s\S]*?\.document-detail-modal[\s\S]*?overflow-y: auto;/, "Long document details must remain scrollable");

assert.match(mobile, /\.mobile-bottom-nav\s*\{[^}]*position:\s*relative/s, "Bottom navigation must stay in document flow");
assert.match(mobile, /\.mobile-bottom-nav\s*\{[^}]*grid-row:\s*3/s, "Bottom navigation must occupy the third shell row");
assert.match(mobile, /\.content\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/s, "Content must fill and scroll within the reserved viewport row");
assert.match(mobile, /\.content\s*\{[^}]*-webkit-overflow-scrolling:\s*touch/s, "Mobile page scrolling must use native momentum scrolling");
assert.match(mobile, /\.modal-backdrop\s*\{[^}]*overflow-y:\s*auto/s, "Long modal overlays must remain scrollable");
assert.match(base, /\.catalog-modal,\.catalog-modal\.wide,\.document-detail-modal\s*\{[^}]*overflow-y:\s*auto/s, "Long document details and forms must remain scrollable");

assert.match(mobile, /inset-block:\s*64px\s+calc\(62px\s*\+\s*env\(safe-area-inset-bottom\)\)/, "Sidebar drawer must stop above the bottom navigation");
assert.doesNotMatch(base, /\.mobile-bottom-nav\s*\{\s*position:\s*fixed/, "Legacy fixed bottom navigation must not be reintroduced");
assert.match(dashboard, /className="[^"]*line-chart"/, "Dashboard must include a line chart");
assert.match(dashboard, /className="[^"]*grouped-chart"/, "Dashboard must include grouped bars");
assert.match(dashboard, /className="donut-chart"/, "Dashboard must include a donut chart");
assert.match(dashboard, /className="ranking-chart"/, "Dashboard must include ranking bars");
const dashboardAggregates = readFileSync("supabase/migrations/20261213154000_dashboard_server_aggregates.sql", "utf8");
assert.ok(dashboard.includes('rpc("dashboard_finance_summary"'), "Dashboard ranking totals must come from the server-side finance summary RPC");
assert.match(dashboardAggregates, /as base_value/, "Server ranking totals must be normalized to the organization base currency");
assert.match(dashboardAggregates, /\* coalesce\(nullif\(d\.exchange_rate, 0\), 1\) as base_value/, "Server ranking totals must multiply document lines by exchange_rate (base-currency normalization)");
assert.ok(dashboard.includes("baseCurrency"), "Ranking charts must identify the currency used");
assert.match(base, /html\[data-theme="dark"\][\s\S]*?\.auth-screen/, "Dark theme must cover authentication surfaces");

console.log("Mobile layout, navigation overlap, chart variety and dark-theme guards passed.");


const sortableTables = readFileSync("src/App.tsx", "utf8");
const polish = readFileSync("src/ux-polish.css", "utf8");
assert.ok(sortableTables.includes('event.target.closest<HTMLElement>(".table-wrap")'), "Wide tables must support mouse drag scrolling");
assert.ok(sortableTables.includes('event.pointerType !== "mouse"'), "Mouse drag must not override native touch scrolling");
assert.ok(sortableTables.includes('event.target.closest("button,a,input,select,textarea,label,[role=\'button\'],[contenteditable=\'true\']")'), "Dragging must not hijack interactive table controls");
assert.ok(sortableTables.includes('active.element.scrollLeft = active.startScrollLeft - dx'), "Dragging must update horizontal table scroll position");
assert.ok(sortableTables.includes('event.stopPropagation()'), "A drag must not activate a table row or control");
assert.match(polish, /\.table-wrap\s*\{[^}]*overflow-x:\s*auto/s, "Wide tables must retain native horizontal overflow");
assert.match(polish, /\.table-wrap\.is-dragging\s*\{[^}]*cursor:\s*grabbing/s, "Wide tables must expose a grabbing cursor during drag");
assert.match(polish, /-webkit-overflow-scrolling:\s*touch/, "Tables must retain momentum scrolling on touch devices");


const mobilePolish = readFileSync("src/ux-polish.css", "utf8");
assert.match(mobilePolish, /--mobile-control-height:\s*38px/, "Mobile controls must use a compact consistent height");
assert.match(mobilePolish, /button, \.primary-button, \.catalog-button[\s\S]*?min-height:\s*var\(--mobile-control-height\)/, "Primary and secondary actions must share compact mobile sizing");
assert.match(mobilePolish, /\.menu-toggle, .theme-toggle, .icon-button[\s\S]*?width:\s*36px/, "Icon actions must not expand to full-width mobile buttons");
assert.doesNotMatch(mobilePolish, /button\[aria-label\][^{]*\{[^}]*width:\s*36px/, "Labeled buttons must never be squeezed to a fixed square width on mobile");
assert.match(mobilePolish, /td button\.catalog-button:not\(\.icon-only-action\)\s*\{[^}]*width:\s*auto !important/, "Labeled table action buttons must keep their natural width");
assert.match(mobilePolish, /\.catalog-form, \.form-grid[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) !important/, "Complex forms must collapse into a readable mobile column");
assert.doesNotMatch(mobilePolish, /\.table-wrap table[^{]*\{[^}]*min-width:\s*680px/, "No table may force a 680px sideways scroll on phones (clipped dates/numbers)");
assert.match(mobilePolish, /\.table-wrap:not\(\.document-detail-lines\) table[\s\S]*?min-width:\s*0 !important/, "Every wrapped table must fit the phone width as labeled cards with no sideways scrolling");
assert.match(mobilePolish, /\.table-container table[\s\S]*?min-width:\s*0 !important/, "Quality tables must also fit the phone width as labeled cards");
assert.ok(app.includes('querySelectorAll<HTMLTableElement>("#root table")'), "Card labels (data-label) must be injected for every table in the app, not only catalog registers");
assert.match(mobilePolish, /\.catalog-modal\.wide\s*\{[^}]*width:\s*min\(920px/, "Wide modals must actually be wide on desktop so document/statement tables do not sideways-scroll");
assert.match(mobilePolish, /\.catalog-table-panel \.table-wrap tbody td > \.catalog-actions \{[^}]*flex-wrap:\s*nowrap !important/, "Mobile card row actions must stay in ONE compact row (equal shares) — never stacked into extra scroll-eating rows");
assert.match(mobilePolish, /\.data-grid-wrap tbody td > \.catalog-actions \{[^}]*flex-wrap:\s*nowrap !important/, "Generic mobile card row actions must also stay in one row");
assert.doesNotMatch(base, /(^|\n|,)\s*\.catalog-actions \{[^}]*flex-wrap:\s*wrap/, "Base styles must not impose a generic wrapping rule on every .catalog-actions (it competes with table row actions) — scope toolbar rules to .module-toolbar");
assert.doesNotMatch(mobile, /(^|\n|,)\s*\.catalog-actions \{ display:grid/, "Mobile overrides must not turn every .catalog-actions (incl. table row actions inside cells) into a two-column grid — scope the grid to .module-toolbar .catalog-actions");
assert.doesNotMatch(mobilePolish, /^\.table-wrap td \.catalog-actions \{/m, "Legacy global td-action wrap rule must stay deleted: td actions are owned by desktop and mobile-card rules only");
assert.match(mobilePolish, /\.modal-backdrop[\s\S]*?align-items:\s*flex-end/, "Mobile dialogs must anchor to the bottom and remain reachable");
assert.match(mobilePolish, /@media \(max-width: 380px\)/, "Very narrow phones must receive an additional layout pass");
assert.match(mobilePolish, /\.erp-period-bar\s*\{[^}]*flex-wrap:\s*nowrap[^}]*overflow-x:\s*auto/s, "Period chips must form one swipeable row on phones instead of stacked rows eating the screen");
// After CSS de-confliction the two declarations have separate single owners
// (flex-wrap in the later register-filters block, overflow in the earlier
// one) — assert each effective owner instead of same-block co-location.
assert.match(mobilePolish, /\.catalog-filters[^{]*\{[^}]*flex-wrap:\s*wrap !important/s, "Register filters (search, selects, dates) must wrap neatly on phones instead of a clipped swipe row");
assert.match(mobilePolish, /\.catalog-filters[^{]*\{[^}]*overflow:\s*visible !important/s, "Register filters must not clip as a swipe row on phones (overflow visible owner)");
assert.match(mobilePolish, /\.period-filter-actions\s*\{[^}]*flex-wrap:\s*nowrap !important[^}]*overflow-x:\s*auto/s, "Reports period actions must stay one swipeable row on phones");
assert.match(mobilePolish, /\.report-filter-fields\s*\{[^}]*flex-wrap:\s*wrap !important[^}]*overflow:\s*visible !important/s, "Report date/search fields must wrap on phones instead of clipping the date inputs");
assert.match(mobilePolish, /@media \(min-width: 761px\)[\s\S]*?\.table-wrap td input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)[\s\S]*?width:\s*100%;\s*min-width:\s*0/, "Desktop editable tables must shrink cell controls to their cell (default-width numeric inputs squeezed the item column and forced sideways scrolling)");
assert.match(mobilePolish, /\.table-container td input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)/, "Desktop quality-style tables must get the same shrink-to-cell controls");
assert.match(mobilePolish, /\.document-detail-lines th:first-child \{ width:\s*22%; \}/, "Document-detail lines must give the item column the widest share so item names read in full on desktop");
