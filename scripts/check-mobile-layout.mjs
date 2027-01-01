import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const mobile = readFileSync("src/mobile-ux-overrides.css", "utf8");
const base = readFileSync("src/styles.css", "utf8");
const uxPolish = readFileSync("src/ux-polish.css", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const reportsSource = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");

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
assert.ok(mobile.includes("@media (max-width: 760px)"), "390px phone viewport must use the mobile layout rules.");
assert.ok(mobile.includes("@media (min-width:761px) and (max-width:1024px)"), "768px and 1024px tablet viewports must use the tablet layout rules.");
assert.ok(base.includes("@media (min-width: 761px)"), "1440px desktop viewport must use the desktop shell rules.");
assert.ok(app.includes('document.documentElement.dir=isArabic?"rtl":"ltr"'), "Language changes must set the document direction for RTL and LTR layouts.");
assert.ok(mobile.includes('[dir="rtl"]') && uxPolish.includes('[dir="ltr"]'), "Mobile and desktop UI styling must include direction-aware RTL and LTR behavior.");
assert.ok(app.includes('document.documentElement.dataset.theme=darkMode?"dark":"light"') && base.includes('html[data-theme="dark"]') && uxPolish.includes('html[data-theme="dark"]'), "Both light and dark theme state must be applied and styled.");
assert.match(base, /\.auth-message\.error\s*\{/, "Error state must have a defined visual treatment.");
assert.match(base, /\.auth-message\.success\s*\{/, "Success state must have a defined visual treatment.");
assert.match(uxPolish, /\.empty-state\s*\{/, "Empty state must have a defined visual treatment.");
assert.match(uxPolish, /\.page-loading\s*\{/, "Loading state must have a defined visual treatment.");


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
assert.ok(dashboard.includes('indicators.financeDisplay(')&&readFileSync("src/lib/financialIndicators.ts","utf8").includes('"dashboard_finance_display"'), "Dashboard ranking totals must come from the server-side finance summary RPC");
assert.match(dashboardAggregates, /as base_value/, "Server ranking totals must be normalized to the organization base currency");
assert.match(dashboardAggregates, /\* coalesce\(nullif\(d\.exchange_rate, 0\), 1\) as base_value/, "Server ranking totals must multiply document lines by exchange_rate (base-currency normalization)");
assert.ok(dashboard.includes("baseCurrency"), "Ranking charts must identify the currency used");

// Mobile dashboard layout: quick actions sit in two equal columns sized by the
// widest label, a lone last chip spans the full row, and the chip box stays
// min-height-only so a wrapped label grows it instead of leaving the button
// (docs/DESIGN_FOUNDATION.md §18). Financial indicator groups flatten into one
// continuous 2-column grid so an odd group never leaves an empty half-row slot.
const polishCss = readFileSync("src/ux-polish.css", "utf8");
const quickActionRow = [...polishCss.matchAll(/\.dashboard-shortcuts-row \{([^}]*)\}/g)].map((m) => m[1]).find((body) => /display: grid/.test(body));
assert.ok(quickActionRow, "Mobile quick actions must be a grid on phones (desktop keeps the wrapping flex row)");
assert.match(quickActionRow, /repeat\(2, minmax\(0, 1fr\)\)/, "Dashboard quick actions sit in two equal columns on phones (§18)");
const shortcutChip = [...polishCss.matchAll(/\.dashboard-shortcuts-row \.dashboard-shortcut \{([^}]*)\}/g)].map((m) => m[1]).pop() || "";
assert.match(shortcutChip, /max-width: 100%/, "A quick-action chip may never be wider than the screen (§18)");
assert.ok(!/(^|;)\s*height\s*:/.test(shortcutChip), "A quick-action chip must stay min-height-only so a wrapped label grows the box instead of leaving it (§18)");
assert.match(polishCss, /\.dashboard-shortcuts-row \.dashboard-shortcut:last-child:nth-child\(odd\) \{ grid-column: 1 \/ -1; \}/, "A lone quick action on the last phone row must span the full row (§18)");
assert.match(readFileSync("src/ux-polish.css", "utf8"), /@media \(max-width: 760px\) \{\s*\.dashboard-financial-summary \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 7px; \}/, "Mobile financial indicators must flatten into one continuous two-column grid");
assert.match(readFileSync("src/ux-polish.css", "utf8"), /\.dashboard-financial-group \{ display: contents; \}/, "Financial groups must dissolve on phones so no group leaves an empty slot");
assert.match(readFileSync("src/ux-polish.css", "utf8"), /\.dashboard-financial-grid \{ display: contents; \}/, "Per-group grids must dissolve into the summary grid on phones");
assert.match(readFileSync("src/ux-polish.css", "utf8"), /\.dashboard-financial-summary \.metric-card \{ order: 0 !important; \}/, "Flattened mobile cards must keep document order instead of per-group inline ordering");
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
assert.match(mobilePolish, /--mobile-control-height:\s*30\.4px/, "Mobile controls must use the 20%-smaller compact height (38px -> 30.4px)");
assert.match(mobilePolish, /button, \.primary-button, \.catalog-button[\s\S]*?min-height:\s*var\(--mobile-control-height\)/, "Primary and secondary actions must share compact mobile sizing");
assert.match(mobilePolish, /\.menu-toggle, .theme-toggle, .icon-button[\s\S]*?width:\s*var\(--mobile-touch-target\)/, "Icon actions must not expand to full-width mobile buttons");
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
assert.match(mobilePolish, /html body #root \.inventory-tabs:not\(\.report-tabs\)\s*\{[^}]*display:\s*grid !important[^}]*repeat\(6, minmax\(0, 1fr\)\)/s, "Module sub-tab rows must be a three-column chip grid on phones, not a ragged wrap");
assert.match(mobilePolish, /html body #root \.inventory-tabs:not\(\.report-tabs\) > button:last-of-type:nth-of-type\(3n \+ 1\)\s*\{[^}]*grid-column:\s*span 6/s, "A single leftover tab must take the whole row");
assert.doesNotMatch(mobilePolish, /html body #root \.inventory-tabs:not\(\.report-tabs\) > \*\s*\{[^}]*flex:\s*0 0 auto/s, "Tab chips must not size themselves by their own text width (that produced ragged rows)");
assert.match(mobilePolish, /@media \(max-width: 380px\)/, "Very narrow phones must receive an additional layout pass");
assert.match(mobilePolish, /\.erp-period-bar, \.period-filter-actions\s*\{[^}]*grid-template-columns:\s*repeat\(6, minmax\(0, 1fr\)\)[^}]*overflow-x:\s*visible/s, "Period chips must form the phone grid (three equal chips per row, no clipped swipe row) so Year/Month/Week/Today are never hidden");
assert.match(mobilePolish, /\.erp-period-bar > button:last-of-type:nth-of-type\(3n \+ 1\)[\s\S]*?grid-column:\s*span 6/, "A single leftover period chip must take the whole row instead of leaving a hole");
// After CSS de-confliction the two declarations have separate single owners
// (flex-wrap in the later register-filters block, overflow in the earlier
// one) — assert each effective owner instead of same-block co-location.
assert.match(mobilePolish, /\.catalog-filters[^{]*\{[^}]*flex-wrap:\s*wrap !important/s, "Register filters (search, selects, dates) must wrap neatly on phones instead of a clipped swipe row");
assert.match(mobilePolish, /\.catalog-filters[^{]*\{[^}]*overflow:\s*visible !important/s, "Register filters must not clip as a swipe row on phones (overflow visible owner)");
assert.match(mobilePolish, /\.period-filter-actions > button\s*\{[^}]*grid-column:\s*span 2/s, "Reports period actions must use the same three-per-row chip grid so the last chips are not cut off");
assert.match(mobilePolish, /\.report-filter-fields\s*\{[^}]*flex-wrap:\s*wrap !important[^}]*overflow:\s*visible !important/s, "Report date/search fields must wrap on phones instead of clipping the date inputs");
assert.match(mobilePolish, /@media \(min-width: 761px\)[\s\S]*?\.table-wrap td input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)[\s\S]*?width:\s*100%;\s*min-width:\s*0/, "Desktop editable tables must shrink cell controls to their cell (default-width numeric inputs squeezed the item column and forced sideways scrolling)");
assert.match(mobilePolish, /\.table-container td input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)/, "Desktop quality-style tables must get the same shrink-to-cell controls");
assert.match(mobilePolish, /\.document-detail-lines th:first-child \{ width:\s*22%; \}/, "Document-detail lines must give the item column the widest share so item names read in full on desktop");
// Mobile review pass: summary footers carry column labels, empty cells are
// hidden, and row-opening controls reach a comfortable tap size.
assert.match(app, /querySelectorAll<HTMLTableRowElement>\("tfoot tr"\)/, "Footer summary cells must be labeled from the header column on mobile too (no grid of unlabeled totals)");
assert.match(app, /el\.dataset\.mobileEmpty="true"/, "Empty body/footer cells must be flagged so mobile hides orphan labels like a blank actions row");
assert.match(mobilePolish, /tfoot th\[data-label\]::before[\s\S]{0,120}content:\s*attr\(data-label\) ": "/, "Mobile footer cells must print their column label before the value");
assert.match(mobilePolish, /td\[data-mobile-empty="true"\][\s\S]{0,80}display:\s*none !important/, "Flagged empty cells must be hidden on phones");
assert.match(mobilePolish, /\.product-name-link,\s*html body #root \.balance-value-link \{[\s\S]{0,80}min-height:\s*38px/, "Row-opening name buttons must reach a 38px tap target on phones");
assert.match(mobilePolish, /\.table-col-picker-button \{ min-height:\s*var\(--mobile-touch-target\)/, "The column chooser button must not stay a 28px tap target on phones");
assert.match(mobilePolish, /tbody td > \.type-chip[\s\S]{0,120}justify-self:\s*start/, "Status chips inside mobile cards must hug their text instead of stretching across the value column");
assert.match(mobilePolish, /input\[type="radio"\] \{ min-width:\s*20px; min-height:\s*20px; \}/, "Checkboxes and radios must be at least 20px on phones");
assert.match(mobilePolish, /\.report-tabs \{[\s\S]{0,80}scrollbar-width:\s*none/, "The reports tab strip must hide its horizontal scrollbar like the other swipe rows");
// Reports screen on phones: desktop sidebar -> grouped native select, its
// collapse toggle hidden, filters stacked cards instead of clipped rows.
assert.match(reportsSource, /className="report-mobile-picker"[\s\S]{0,320}<optgroup key=\{g\.title\} label=\{g\.title\}>/, "Reports must offer a grouped mobile report picker built from reportGroups");
assert.match(reportsSource, /<select value=\{report\} onChange=\{e=>setReport\(e\.target\.value as Report\)\}>/, "The mobile report picker must drive the same setReport state as the sidebar");
assert.match(reportsSource, /className="catalog-button report-sidebar-toggle"/, "The desktop sidebar toggle must carry a class so it can be hidden on phones");
assert.match(mobilePolish, /\.report-sidebar,\s*html body #root \.report-sidebar-toggle \{ display:\s*none !important; \}/, "Phones must hide the sideways sidebar and its desktop-only toggle");
assert.match(mobilePolish, /\.reports-page \.report-filter-fields \{[\s\S]{0,160}display:\s*grid !important;[\s\S]{0,80}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/, "Reports filter fields must form a two-column grid on phones, not a clipped nowrap row");
assert.match(mobilePolish, /\.reports-page \.report-filter-fields label \{[\s\S]{0,120}flex-direction:\s*column/, "Report filter labels must stack their caption above the full-width control on phones");
assert.match(mobilePolish, /\.reports-page \.report-filter-fields label > \.erp-date-shell,[\s\S]{0,520}width:\s*100% !important;/, "Report date/select/search controls must fill their mobile grid cell");
assert.match(mobilePolish, /\.reports-page \.report-filter-fields label > \.erp-date-shell,[\s\S]{0,520}flex:\s*0 0 auto !important;/, "Report controls must keep their natural height instead of stretching to a tall sibling's grid row");
assert.match(mobilePolish, /\.reports-page \.report-filter-fields > label:has\(\.erp-period-filter\) \{ grid-column:\s*1 \/ -1; \}/, "The wrapped period chip strip must span the full phone filter row instead of forming a tall narrow column");
assert.match(mobilePolish, /\.report-filters label:not\(:has\(\.erp-period-filter\)\) \{ grid-column:\s*auto !important; \}/, "The <=380px reset must not cancel the full-row period chip strip");

// Mobile compact cards: registers, settings, document detail lines and
// document/statement modals pair fields two per row with an inline
// "label: value" pseudo-element — every register column stays visible (no
// hidden low-value columns) at roughly the same card height, while action
// and input cells span the full card width.
assert.doesNotMatch(mobilePolish, /\.register-compact/, "Phones must not hide register columns through a .register-compact override; every column stays visible in the compact card grid");
assert.match(mobilePolish, /\.table-wrap:not\(\.document-detail-lines\) tbody tr,\s*\.table-container tbody tr, \.report-table-wrap tbody tr, \.data-grid-wrap tbody tr \{[\s\S]{0,100}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/, "Generic mobile cards must pair fields in a two-column grid");
assert.match(mobilePolish, /\.table-wrap:not\(\.document-detail-lines\) tbody td,\s*\.table-container tbody td, \.report-table-wrap tbody td, \.data-grid-wrap tbody td \{[\s\S]{0,120}display:\s*block !important;[\s\S]{0,120}text-align:\s*start;/, "Generic card cells must flow inline so label and value share one line");
assert.match(mobilePolish, /\.table-wrap:not\(\.document-detail-lines\) tbody td::before,\s*\.table-container tbody td::before,\s*\.report-table-wrap tbody td::before, \.data-grid-wrap tbody td::before \{\s*content:\s*attr\(data-label\) ": "/, "Generic card cells must print \"label: \" inline before their value");
assert.match(mobilePolish, /html body #root \.table-wrap:not\(\.document-detail-lines\) tbody td:has\(> \.catalog-actions\),[\s\S]{0,420}display:\s*grid !important; grid-column:\s*1 \/ -1; gap:\s*3px;\s*grid-template-columns:\s*minmax\(0, 1fr\)/, "Generic row action cells must span the full card width under their label");
assert.match(mobilePolish, /\.catalog-table-panel \.table-wrap tbody tr \{[\s\S]{0,100}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);[\s\S]{0,80}gap:\s*2px 12px;/, "Catalog register cards must pair fields tightly in a two-column grid");
assert.match(mobilePolish, /\.catalog-table-panel \.table-wrap tbody td \{[\s\S]{0,100}display:\s*block !important;[\s\S]{0,140}font-size:\s*12px; line-height:\s*1\.55;/, "Catalog register cells must be compact inline fields");
assert.match(mobilePolish, /\.catalog-table-panel \.table-wrap tbody td::before \{\s*content:\s*attr\(data-label\) ": "/, "Catalog register cells must print \"label: \" inline before their value");
assert.match(mobilePolish, /html body #root \.catalog-table-panel \.table-wrap tbody td:has\(> \.catalog-actions\) \{\s*display:\s*grid !important; grid-column:\s*1 \/ -1; gap:\s*3px;\s*grid-template-columns:\s*minmax\(0, 1fr\)/, "Catalog row action cells must span the full card width");
assert.match(mobilePolish, /html body #root \.settings-panel tbody tr \{[\s\S]{0,100}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);[\s\S]{0,80}gap:\s*2px 12px;/, "Settings tables must use the same two-column compact card grid");
assert.match(mobilePolish, /html body #root \.settings-panel tbody td::before \{\s*content:\s*attr\(data-label\) ": "/, "Settings cards must print inline field labels");
assert.match(mobilePolish, /\.document-detail-lines tbody tr \{[\s\S]{0,100}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\); gap:\s*2px 10px;/, "Document detail line cards must pair fields tightly in two columns");
assert.match(mobilePolish, /\.document-detail-lines tbody td:has\(input\)[\s\S]{0,220}grid-column:\s*1 \/ -1;/, "Document detail input cells must span the full card width");
assert.match(mobilePolish, /\.document-detail-modal tbody tr, \.party-statement-modal tbody tr \{[\s\S]{0,100}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\); gap:\s*2px 10px;/, "Document/statement modal rows must pair fields tightly in two columns");
assert.match(mobilePolish, /\.document-detail-modal tbody td\[data-label\]::before,\s*\.party-statement-modal tbody td\[data-label\]::before \{\s*content:\s*attr\(data-label\) ": "/, "Document/statement modal cells must print \"label: \" inline before their value");
assert.match(mobilePolish, /html body #root \.catalog-table-panel \.table-wrap tbody td > \.catalog-actions \{\s*display:\s*flex; flex-wrap:\s*nowrap !important;/, "Action buttons inside compact cards must stay in one row");

// Final UI pass: hidden desktop sidebar must release the content column;
// reports filters must collapse behind an accessible toggle; tablet cards
// use three columns; and the 1440px invoice register keeps status/actions
// visible without a horizontal scrollbar.
assert.match(mobile, /\.layout\.sidebar-hidden \.content \{ grid-column:2; \}/, "Hidden desktop sidebar must place content in the second grid column");
assert.match(reportsSource, /className="catalog-button report-filter-toggle"[\s\S]{0,220}aria-expanded=\{filtersOpen\}[\s\S]{0,120}aria-controls="report-filter-fields"/, "Reports filter toggle must expose expanded state and its controlled panel");
assert.match(reportsSource, /className=\{filtersOpen\?"report-filters filters-open":"report-filters"\}/, "Reports filter panel must reflect the toggle state");
// The timeline bar has no collapse toggle, so hiding its fields would make them
// unreachable on phones: the collapse rule must exclude it explicitly.
assert.match(mobilePolish, /\.reports-page \.report-filters:not\(\.filters-open\):not\(\.timeline-filters\) \.report-filter-fields \{ display:\s*none !important; \}/, "Closed report filters must not render their fields (timeline excluded: it has no toggle)");
assert.match(mobilePolish, /\.reports-page \.report-filters\.filters-open \.report-filter-fields \{[\s\S]{0,120}display:\s*grid !important;[\s\S]{0,80}grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/, "Open report filters must use a two-column grid");
assert.match(mobilePolish, /@media \(min-width: 901px\) and \(max-width: 1024px\)[\s\S]{0,220}grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\) !important/, "Tablet registers must use three-column cards");
assert.match(mobilePolish, /\.invoice-register-table th:nth-child\(11\)[\s\S]{0,240}display:\s*none/, "1440px invoice register must hide low-priority columns");
assert.match(readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8"), /<table className="invoice-register-table">/, "Invoice register must carry the responsive table class");

// Open report filters use the full panel width on tablets; phone topbar
// keeps the full brand visible without clipping.
assert.match(mobilePolish, /\.reports-page \.report-filters\.filters-open \{ display:\s*block !important; width:\s*100%; \}/, "Open report filters must occupy the full panel width");
assert.match(mobilePolish, /@media \(min-width: 761px\) and \(max-width: 1000px\)[\s\S]{0,180}grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\) !important/, "Tablet report filters must use three compact columns");
assert.match(mobile, /\.topbar \{ gap:3px; padding-inline:6px; \}/, "Phone topbar must use compact spacing");
assert.match(mobile, /\.brand-copy strong \{[^}]*font-size:11\.5px; letter-spacing:-\.5px;/, "Phone brand must stay visible without ellipsis");
