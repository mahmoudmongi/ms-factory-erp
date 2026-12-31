import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, CalendarClock, Download, FileSpreadsheet, Filter, Phone, Plus, RefreshCw, Search, Settings2, Target, UserRound } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, getDatabaseError, getErpScope, localDateString } from "../../lib/erp";
import { useActionPermissions } from "../../lib/actionPermissions";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { formatDate, shortDocumentNumber } from "../../lib/format";
import { fmtMoney } from "../../lib/money";
import { downloadExcelFile } from "../../lib/export";
import LeadFormModal from "./LeadFormModal";
import LeadFileModal from "./LeadFileModal";
import PipelineBoard from "./PipelineBoard";
import CrmReports from "./CrmReports";
import CrmSettingsPanel from "./CrmSettingsPanel";
import ImportLeadsModal from "./ImportLeadsModal";
import {
  bandLabel, effectiveBand, isOpenLead, isOverdue, priorityLabel, sourceLabel, stageLabel, statusLabel, words,
  type CrmTab, type FollowUp, type InteractionResult, type Lead, type LeadSource, type LossReason, type PipelineStage,
  type ScoringRule, type StaffUser, type TeamMember, type CrmSettings,
} from "./crmShared";

type Props = { language: Language; canWrite?: boolean; isActive?: boolean; initialLeadId?: string; onLeadOpened?: () => void };

export default function CrmPage({ language, canWrite = false, isActive = true, initialLeadId = "", onLeadOpened }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const perms = useActionPermissions();
  const [tab, setTab] = useState<CrmTab>("leads");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [scope, setScope] = useState({ organizationId: "", branchId: "", userId: "" });
  const [leads, setLeads] = useState<Lead[]>([]);
  const [followups, setFollowups] = useState<FollowUp[]>([]);
  const [sources, setSources] = useState<LeadSource[]>([]);
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [lossReasons, setLossReasons] = useState<LossReason[]>([]);
  const [results, setResults] = useState<InteractionResult[]>([]);
  const [rules, setRules] = useState<ScoringRule[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [settings, setSettings] = useState<CrmSettings | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [assignTarget, setAssignTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [openLeadId, setOpenLeadId] = useState("");

  const canCreate = canWrite && perms.can("crm.leads.create");
  const canEdit = canWrite && perms.can("crm.leads.edit");
  const canDistribute = canWrite && perms.can("crm.distribute");
  const canInteract = canWrite && perms.can("crm.interact");
  const canConvert = canWrite && perms.can("crm.convert");
  const canImport = canWrite && perms.can("crm.leads.import");
  const canReports = perms.canRead("crm.reports.view");
  const canSettings = canWrite && perms.can("crm.settings.manage");
  const canScore = canWrite && perms.can("crm.score.override");

  const load = useCallback(async () => {
    if (!db) { setLoading(false); return; }
    setError("");
    try {
      const current = await getErpScope();
      setScope(current);
      const [leadResult, followResult, sourceResult, stageResult, lossResult, resultResult, ruleResult, teamResult, userResult, settingResult] = await Promise.all([
        fetchAllRows<Lead>(db.from("crm_leads").select("*").eq("branch_id", current.branchId).order("created_at", { ascending: false })),
        fetchAllRows<FollowUp>(db.from("crm_followups").select("*").eq("branch_id", current.branchId).eq("status", "open").order("due_at")),
        fetchAllRows<LeadSource>(db.from("crm_lead_sources").select("*").eq("organization_id", current.organizationId).order("sort_order")),
        fetchAllRows<PipelineStage>(db.from("crm_pipeline_stages").select("*").eq("organization_id", current.organizationId).order("sort_order")),
        fetchAllRows<LossReason>(db.from("crm_loss_reasons").select("*").eq("organization_id", current.organizationId).order("sort_order")),
        fetchAllRows<InteractionResult>(db.from("crm_interaction_results").select("*").eq("organization_id", current.organizationId).order("sort_order")),
        fetchAllRows<ScoringRule>(db.from("crm_scoring_rules").select("*").eq("organization_id", current.organizationId).order("sort_order")),
        fetchAllRows<TeamMember>(db.from("crm_team_members").select("id,user_id,regions,specialties,max_open_leads,is_available").eq("branch_id", current.branchId)),
        fetchAllRows<StaffUser>(db.from("profiles").select("id,display_name").eq("is_active", true).order("display_name")),
        db.from("crm_settings").select("hot_threshold,warm_threshold,stale_days,followup_overdue_hours,auto_assign_enabled").eq("organization_id", current.organizationId).maybeSingle(),
      ]);
      const firstError = leadResult.error || followResult.error || sourceResult.error || stageResult.error;
      if (firstError) throw firstError;
      setLeads(leadResult.data || []);
      setFollowups(followResult.data || []);
      setSources(sourceResult.data || []);
      setStages(stageResult.data || []);
      setLossReasons(lossResult.data || []);
      setResults(resultResult.data || []);
      setRules(ruleResult.data || []);
      setTeam(teamResult.data || []);
      setUsers(userResult.data || []);
      setSettings((settingResult.data as CrmSettings) || null);
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally {
      setLoading(false);
    }
  }, [db, language]);

  useEffect(() => { void load(); }, [load]);
  useErpRealtimeRefresh(load, ["crm_leads", "crm_followups", "crm_interactions", "crm_opportunities"], isActive);

  useEffect(() => {
    if (!initialLeadId) return;
    setOpenLeadId(initialLeadId);
    onLeadOpened?.();
  }, [initialLeadId, onLeadOpened]);

  const sourceById = useMemo(() => new Map(sources.map((item) => [item.id, item])), [sources]);
  const stageById = useMemo(() => new Map(stages.map((item) => [item.id, item])), [stages]);
  const userById = useMemo(() => new Map(users.map((item) => [item.id, item])), [users]);

  const userName = useCallback((id: string | null) => (id ? userById.get(id)?.display_name || "—" : "—"), [userById]);

  const visibleLeads = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return leads.filter((lead) => {
      if (statusFilter !== "all" && lead.status !== statusFilter) return false;
      if (sourceFilter !== "all" && lead.source_id !== sourceFilter) return false;
      if (ownerFilter !== "all" && lead.assigned_to !== ownerFilter) return false;
      if (!needle) return true;
      return [lead.lead_number, lead.full_name, lead.company_name, lead.phone, lead.phone_alt, lead.email, lead.governorate, lead.business_activity]
        .some((value) => (value || "").toLowerCase().includes(needle));
    });
  }, [leads, query, statusFilter, sourceFilter, ownerFilter]);

  const myLeads = useMemo(() => leads.filter((lead) => lead.assigned_to === scope.userId && isOpenLead(lead)), [leads, scope.userId]);
  const unassigned = useMemo(() => leads.filter((lead) => !lead.assigned_to && isOpenLead(lead)), [leads]);
  const myTasks = useMemo(() => followups.filter((task) => task.assigned_to === scope.userId), [followups, scope.userId]);
  const openLead = useMemo(() => leads.find((lead) => lead.id === openLeadId) || null, [leads, openLeadId]);

  const kpi = useMemo(() => ({
    total: leads.length,
    fresh: leads.filter((lead) => lead.status === "new").length,
    interested: leads.filter((lead) => ["hot", "warm"].includes(effectiveBand(lead) || "") || ["qualified", "negotiation"].includes(lead.status)).length,
    due: followups.filter((task) => new Date(task.due_at).getTime() <= Date.now() + 86_400_000).length,
    overdue: followups.filter((task) => new Date(task.due_at).getTime() < Date.now()).length,
    won: leads.filter((lead) => lead.status === "won").length,
    lost: leads.filter((lead) => lead.status === "lost").length,
    pipeline: leads.filter(isOpenLead).reduce((sum, lead) => sum + Number(lead.expected_value || 0), 0),
  }), [leads, followups]);

  async function assign(leadIds: string[], target: string, method: string) {
    if (!canDistribute || !target || !leadIds.length) return;
    setBusy(true); setError(""); setNotice("");
    try {
      for (const leadId of leadIds) {
        const { error: assignError } = await db.rpc("crm_assign_lead", { p_lead_id: leadId, p_user_id: target, p_method: method, p_note: null });
        if (assignError) throw assignError;
      }
      setNotice(ar ? `تم إسناد ${leadIds.length} عميل.` : `${leadIds.length} lead(s) assigned.`);
      setSelected([]);
      await load();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setBusy(false); }
  }

  async function autoDistribute(strategy: "round_robin" | "region" | "specialty" | "workload") {
    if (!canDistribute) return;
    const ids = selected.length ? selected : unassigned.map((lead) => lead.id);
    if (!ids.length) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { data, error: rpcError } = await db.rpc("crm_auto_assign_leads", { p_lead_ids: ids, p_strategy: strategy, p_branch_id: scope.branchId });
      if (rpcError) throw rpcError;
      setNotice(ar ? `تم توزيع ${Number(data) || 0} عميل تلقائياً.` : `${Number(data) || 0} lead(s) auto-distributed.`);
      setSelected([]);
      await load();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setBusy(false); }
  }

  async function completeTask(task: FollowUp) {
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: rpcError } = await db.rpc("crm_complete_followup", { p_followup_id: task.id, p_outcome: null, p_cancel: false });
      if (rpcError) throw rpcError;
      setNotice(t.completed);
      await load();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setBusy(false); }
  }

  function toggleSelected(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  function exportLeads() {
    downloadExcelFile(`MS-Factory-CRM-Leads-${localDateString()}`, [
      t.number, t.name, t.company, t.phone, t.phoneAlt, t.email, t.governorate, t.businessActivity, t.source, t.stage,
      t.assignedTo, t.status, t.band, t.score, t.expectedValue, t.lastContact, t.nextFollowUp, t.created,
    ], visibleLeads.map((lead) => [
      shortDocumentNumber(lead.lead_number), lead.full_name, lead.company_name || "", lead.phone || "", lead.phone_alt || "",
      lead.email || "", lead.governorate || "", lead.business_activity || "", sourceLabel(sourceById.get(lead.source_id || ""), ar),
      stageLabel(stageById.get(lead.stage_id || ""), ar), userName(lead.assigned_to), statusLabel(lead.status, t),
      bandLabel(effectiveBand(lead), t), Number(lead.score), Number(lead.expected_value),
      lead.last_contact_at ? formatDate(lead.last_contact_at) : "", lead.next_follow_up_at ? formatDate(lead.next_follow_up_at) : "",
      formatDate(lead.created_at),
    ]));
  }

  const tabs: { key: CrmTab; label: string; visible: boolean }[] = [
    { key: "leads", label: t.tabs.leads, visible: true },
    { key: "distribution", label: t.tabs.distribution, visible: canDistribute },
    { key: "telesales", label: t.tabs.telesales, visible: true },
    { key: "pipeline", label: t.tabs.pipeline, visible: true },
    { key: "tasks", label: t.tabs.tasks, visible: true },
    { key: "reports", label: t.tabs.reports, visible: canReports },
    { key: "settings", label: t.tabs.settings, visible: canSettings },
  ];

  return <section className="crm-page">
    <div className="module-toolbar">
      <div><h2>{t.title}</h2><p>{t.subtitle}</p></div>
      <div className="catalog-actions">
        <button className="catalog-button" onClick={() => void load()} disabled={loading} title={t.refresh}><RefreshCw size={15}/>{t.refresh}</button>
        <button className="catalog-button export-excel-button" onClick={exportLeads} disabled={!visibleLeads.length} title={t.export}><Download size={15}/>{t.export}</button>
        {canImport && <button className="catalog-button" onClick={() => setShowImport(true)}><FileSpreadsheet size={15}/>{t.importLeads}</button>}
        {canCreate && <button className="catalog-button primary" onClick={() => { setEditing(null); setShowForm(true); }}><Plus size={15}/>{t.newLead}</button>}
      </div>
    </div>

    <div className="inventory-tabs crm-tabs">
      {tabs.filter((item) => item.visible).map((item) =>
        <button key={item.key} className={tab === item.key ? "selected" : ""} onClick={() => setTab(item.key)}>{item.label}</button>)}
    </div>

    {error && <div className="auth-message error" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}

    {tab === "leads" && <>
      <div className="catalog-summary crm-summary">
        <article><span>{t.kpiTotal}</span><strong>{kpi.total}</strong></article>
        <article><span>{t.kpiNew}</span><strong>{kpi.fresh}</strong></article>
        <article><span>{t.kpiInterested}</span><strong>{kpi.interested}</strong></article>
        <article><span>{t.kpiDue}</span><strong>{kpi.due}</strong></article>
        <article><span>{t.kpiOverdue}</span><strong className={kpi.overdue ? "negative-value" : ""}>{kpi.overdue}</strong></article>
        <article><span>{t.kpiWon}</span><strong>{kpi.won}</strong></article>
        <article><span>{t.kpiLost}</span><strong>{kpi.lost}</strong></article>
        <article><span>{t.kpiPipeline}</span><strong className="tabular">{fmtMoney(kpi.pipeline)}</strong></article>
      </div>

      <div className="crm-filters">
        <div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.search}/></div>
        <label className="crm-filter-field"><Filter size={14}/><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="all">{t.allStatuses}</option>
          {["new", "assigned", "contacted", "qualified", "negotiation", "won", "lost", "duplicate"].map((status) =>
            <option key={status} value={status}>{statusLabel(status, t)}</option>)}
        </select></label>
        <select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
          <option value="all">{t.allSources}</option>
          {sources.map((source) => <option key={source.id} value={source.id}>{sourceLabel(source, ar)}</option>)}
        </select>
        <select value={ownerFilter} onChange={(event) => setOwnerFilter(event.target.value)}>
          <option value="all">{t.allEmployees}</option>
          {users.map((user) => <option key={user.id} value={user.id}>{user.display_name}</option>)}
        </select>
      </div>

      <div className="panel catalog-table-panel">
        <div className="table-wrap">
          <table className="crm-table">
            <thead><tr>
              <th>{t.number}</th><th>{t.name}</th><th>{t.company}</th><th>{t.phone}</th><th>{t.source}</th>
              <th>{t.stage}</th><th>{t.assignedTo}</th><th>{t.band}</th><th>{t.nextFollowUp}</th><th>{t.status}</th><th>{t.actions}</th>
            </tr></thead>
            <tbody>
              {visibleLeads.map((lead) => {
                const band = effectiveBand(lead);
                return <tr key={lead.id} className="clickable-document-row" tabIndex={0} onClick={() => setOpenLeadId(lead.id)}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setOpenLeadId(lead.id); } }}>
                  <td data-label={t.number} className="document-number">{shortDocumentNumber(lead.lead_number)}</td>
                  <td data-label={t.name} className="product-name-cell"><strong>{lead.full_name}</strong>{lead.priority !== "normal" && <span className={`crm-pill crm-priority-${lead.priority}`}>{priorityLabel(lead.priority, t)}</span>}</td>
                  <td data-label={t.company}>{lead.company_name || "—"}</td>
                  <td data-label={t.phone}>{lead.phone ? <span className="crm-nowrap"><Phone size={12}/>{lead.phone}</span> : "—"}</td>
                  <td data-label={t.source}>{sourceLabel(sourceById.get(lead.source_id || ""), ar)}</td>
                  <td data-label={t.stage}><span className="type-chip" style={stageById.get(lead.stage_id || "")?.color ? { borderColor: stageById.get(lead.stage_id || "")?.color || undefined } : undefined}>{stageLabel(stageById.get(lead.stage_id || ""), ar)}</span></td>
                  <td data-label={t.assignedTo}>{userName(lead.assigned_to)}</td>
                  <td data-label={t.band}>{band ? <span className={`crm-pill crm-band-${band}`}>{bandLabel(band, t)}</span> : "—"}</td>
                  <td data-label={t.nextFollowUp} className={isOverdue(lead) ? "negative-value" : ""}>{lead.next_follow_up_at ? formatDate(lead.next_follow_up_at) : "—"}</td>
                  <td data-label={t.status}><span className={`stock-pill crm-status-${lead.status}`}>{statusLabel(lead.status, t)}</span></td>
                  <td data-label={t.actions}>
                    <div className="catalog-actions">
                      <button className="catalog-button icon-only-action" title={t.open} aria-label={t.open} onClick={(event) => { event.stopPropagation(); setOpenLeadId(lead.id); }}><UserRound size={15}/></button>
                      {canEdit && isOpenLead(lead) && <button className="catalog-button icon-only-action" title={t.editLead} aria-label={t.editLead} onClick={(event) => { event.stopPropagation(); setEditing(lead); setShowForm(true); }}><Settings2 size={15}/></button>}
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        {loading && <div className="empty-state">{t.loading}</div>}
        {!loading && !visibleLeads.length && <div className="empty-state">{t.empty}</div>}
      </div>
    </>}

    {tab === "distribution" && <>
      <div className="crm-panel-head">
        <div><h3>{t.tabs.distribution}</h3><p>{t.distributionHint}</p></div>
        <div className="catalog-actions">
          <button className="catalog-button" onClick={() => setSelected(unassigned.map((lead) => lead.id))}><Target size={15}/>{t.selectAll}</button>
          <button className="catalog-button" disabled={busy || (!selected.length && !unassigned.length)} onClick={() => void autoDistribute("round_robin")}><ArrowRightLeft size={15}/>{t.autoDistribute}</button>
          <button className="catalog-button" disabled={busy || (!selected.length && !unassigned.length)} onClick={() => void autoDistribute("region")}>{ar ? "توزيع حسب المحافظة" : "Distribute by region"}</button>
          <button className="catalog-button" disabled={busy || (!selected.length && !unassigned.length)} onClick={() => void autoDistribute("workload")}>{ar ? "توزيع حسب الحمل" : "Distribute by workload"}</button>
        </div>
      </div>
      <div className="crm-filters">
        <label className="crm-filter-field"><UserRound size={14}/><select value={assignTarget} onChange={(event) => setAssignTarget(event.target.value)}>
          <option value="">{t.assignTo}</option>
          {users.map((user) => <option key={user.id} value={user.id}>{user.display_name}</option>)}
        </select></label>
        <button className="catalog-button primary" disabled={busy || !assignTarget || !selected.length} onClick={() => void assign(selected, assignTarget, "manual")}>{t.distribute} ({selected.length})</button>
        <span className="crm-muted">{t.selected}: {selected.length} · {ar ? "غير مسند" : "Unassigned"}: {unassigned.length}</span>
      </div>
      <div className="panel catalog-table-panel"><div className="table-wrap"><table>
        <thead><tr><th/><th>{t.number}</th><th>{t.name}</th><th>{t.company}</th><th>{t.phone}</th><th>{t.governorate}</th><th>{t.source}</th><th>{t.collectedBy}</th><th>{t.assignedTo}</th></tr></thead>
        <tbody>
          {[...unassigned, ...leads.filter((lead) => lead.assigned_to && isOpenLead(lead))].map((lead) => <tr key={lead.id}>
            <td><input type="checkbox" checked={selected.includes(lead.id)} onChange={() => toggleSelected(lead.id)} aria-label={`${t.selected} ${lead.lead_number}`}/></td>
            <td data-label={t.number} className="document-number">{shortDocumentNumber(lead.lead_number)}</td>
            <td data-label={t.name}>{lead.full_name}</td>
            <td data-label={t.company}>{lead.company_name || "—"}</td>
            <td data-label={t.phone}>{lead.phone || "—"}</td>
            <td data-label={t.governorate}>{lead.governorate || "—"}</td>
            <td data-label={t.source}>{sourceLabel(sourceById.get(lead.source_id || ""), ar)}</td>
            <td data-label={t.collectedBy}>{userName(lead.collected_by)}</td>
            <td data-label={t.assignedTo}>{userName(lead.assigned_to)}</td>
          </tr>)}
        </tbody>
      </table></div>
        {!unassigned.length && !leads.some((lead) => lead.assigned_to && isOpenLead(lead)) && <div className="empty-state">{t.empty}</div>}
      </div>
    </>}

    {tab === "telesales" && <>
      <div className="crm-panel-head">
        <div><h3>{t.myLeads}</h3><p>{ar ? "سجّل كل محاولة تواصل، وحدّد المتابعة القادمة، وأغلق الصفقة عند الاتفاق." : "Record every attempt, set the next follow-up and close the deal when agreed."}</p></div>
        <div className="catalog-actions">
          <button className="catalog-button" onClick={() => setTab("tasks")}><CalendarClock size={15}/>{t.tabs.tasks} ({myTasks.length})</button>
        </div>
      </div>
      <div className="crm-lead-grid">
        {myLeads.map((lead) => <article key={lead.id} className="crm-lead-card">
          <header>
            <div>
              <strong>{lead.full_name}</strong>
              <small>{lead.company_name || lead.lead_number}</small>
            </div>
            <span className={`crm-pill crm-band-${effectiveBand(lead) || "cold"}`}>{bandLabel(effectiveBand(lead), t)}</span>
          </header>
          <dl>
            <div><dt>{t.phone}</dt><dd dir="ltr">{lead.phone || "—"}</dd></div>
            <div><dt>{t.governorate}</dt><dd>{lead.governorate || "—"}</dd></div>
            <div><dt>{t.stage}</dt><dd>{stageLabel(stageById.get(lead.stage_id || ""), ar)}</dd></div>
            <div><dt>{t.nextFollowUp}</dt><dd className={isOverdue(lead) ? "negative-value" : ""}>{lead.next_follow_up_at ? formatDate(lead.next_follow_up_at) : "—"}</dd></div>
            <div><dt>{t.attempts}</dt><dd>{lead.contact_attempts}</dd></div>
            <div><dt>{t.expectedValue}</dt><dd className="tabular">{fmtMoney(lead.expected_value)}</dd></div>
          </dl>
          <footer>
            <button className="catalog-button primary" onClick={() => setOpenLeadId(lead.id)}><Phone size={15}/>{t.logContact}</button>
            <button className="catalog-button" onClick={() => setOpenLeadId(lead.id)}><UserRound size={15}/>{t.profile}</button>
          </footer>
        </article>)}
      </div>
      {!myLeads.length && <div className="empty-state">{ar ? "لا يوجد عملاء مسندون إليك الآن." : "No leads assigned to you right now."}</div>}
    </>}

    {tab === "pipeline" && <PipelineBoard language={language} leads={leads} stages={stages} lossReasons={lossReasons} sourceById={sourceById}
      userById={userById} canMove={canInteract || canDistribute} onOpen={setOpenLeadId} onChanged={load}/>}

    {tab === "tasks" && <>
      <div className="crm-panel-head"><div><h3>{t.tasksTitle}</h3><p>{ar ? "المتابعات المستحقة والمتأخرة لكل موظف" : "Due and late follow-ups per employee"}</p></div></div>
      <div className="panel catalog-table-panel"><div className="table-wrap"><table>
        <thead><tr><th>{t.taskTitle}</th><th>{t.name}</th><th>{t.assignedTo}</th><th>{t.due}</th><th>{t.priority}</th><th>{t.actions}</th></tr></thead>
        <tbody>
          {followups.map((task) => {
            const lead = leads.find((item) => item.id === task.lead_id);
            const late = new Date(task.due_at).getTime() < Date.now();
            return <tr key={task.id} className={late ? "crm-task-late" : ""}>
              <td data-label={t.taskTitle}>{task.title}</td>
              <td data-label={t.name}>{lead?.full_name || "—"}</td>
              <td data-label={t.assignedTo}>{userName(task.assigned_to)}</td>
              <td data-label={t.due} className={late ? "negative-value" : ""}>{formatDate(task.due_at)}</td>
              <td data-label={t.priority}><span className={`crm-pill crm-priority-${task.priority}`}>{priorityLabel(task.priority, t)}</span></td>
              <td data-label={t.actions}><div className="catalog-actions">
                <button className="catalog-button" disabled={busy} onClick={() => void completeTask(task)}>{t.complete}</button>
                {lead && <button className="catalog-button icon-only-action" title={t.open} aria-label={t.open} onClick={() => setOpenLeadId(lead.id)}><UserRound size={15}/></button>}
              </div></td>
            </tr>;
          })}
        </tbody>
      </table></div>
        {!followups.length && <div className="empty-state">{t.noTasks}</div>}
      </div>
    </>}

    {tab === "reports" && canReports && <CrmReports language={language} organizationId={scope.organizationId} branchId={scope.branchId}/>}

    {tab === "settings" && canSettings && <CrmSettingsPanel language={language} organizationId={scope.organizationId} branchId={scope.branchId}
      sources={sources} stages={stages} lossReasons={lossReasons} results={results} rules={rules} team={team} users={users} settings={settings} onChanged={load}/>}

    {showForm && <LeadFormModal language={language} organizationId={scope.organizationId} branchId={scope.branchId} sources={sources}
      lead={editing} onClose={() => setShowForm(false)} onSaved={async (leadId) => { setShowForm(false); await load(); setOpenLeadId(leadId); }}/>}

    {showImport && <ImportLeadsModal language={language} organizationId={scope.organizationId} branchId={scope.branchId} sources={sources}
      onClose={() => setShowImport(false)} onImported={load}/>}

    {openLead && <LeadFileModal language={language} lead={openLead} stages={stages} lossReasons={lossReasons} results={results}
      sources={sources} users={users} canInteract={canInteract} canConvert={canConvert} canScore={canScore} canEdit={canEdit}
      onClose={() => setOpenLeadId("")} onChanged={load} onEdit={(lead) => { setEditing(lead); setShowForm(true); }}/>}
  </section>;
}
