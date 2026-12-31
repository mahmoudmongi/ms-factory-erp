import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRightLeft, BadgeCheck, CalendarClock, Check, History, Pencil, Phone, Star, Target, UserRoundCheck, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, getDatabaseError } from "../../lib/erp";
import { formatDate, shortDocumentNumber } from "../../lib/format";
import { fmtMoney } from "../../lib/money";
import DateInput from "../../components/DateInput";
import MoneyInput from "../../components/MoneyInput";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import {
  bandLabel, effectiveBand, interactionTypeLabel, isOpenLead, priorityLabel, sourceLabel, stageLabel, statusLabel, words,
  type ActivityLog, type Interaction, type InteractionResult, type Lead, type LeadAssignment, type LeadSource, type LossReason,
  type PipelineStage, type StaffUser, type FollowUp,
} from "./crmShared";

type Props = {
  language: Language; lead: Lead; stages: PipelineStage[]; lossReasons: LossReason[]; results: InteractionResult[];
  sources: LeadSource[]; users: StaffUser[]; canInteract: boolean; canConvert: boolean; canScore: boolean; canEdit: boolean;
  onClose: () => void; onChanged: () => void | Promise<void>; onEdit: (lead: Lead) => void;
};

type Opportunity = { id: string; expected_value: number; probability: number; stage_id: string | null; expected_close_date: string | null; status: string; title: string | null; competitor: string | null };

export default function LeadFileModal({ language, lead, stages, lossReasons, results, sources, users, canInteract, canConvert, canScore, canEdit, onClose, onChanged, onEdit }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const [interactions, setInteractions] = useState<Interaction[]>([]);
  const [followups, setFollowups] = useState<FollowUp[]>([]);
  const [assignments, setAssignments] = useState<LeadAssignment[]>([]);
  const [activity, setActivity] = useState<ActivityLog[]>([]);
  const [party, setParty] = useState<{ party_code: string; name_ar: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showContact, setShowContact] = useState(false);
  const [draft, setDraft] = useState({
    interaction_type: "call",
    result_id: results.find((row) => row.code === "contacted")?.id || "",
    occurred_at: new Date().toISOString().slice(0, 16),
    duration_minutes: "",
    feedback: "",
    customer_response: "",
    interested_products: lead.interested_products || "",
    needs: "",
    budget: "",
    objections: "",
    next_step: "",
    next_follow_up_at: "",
    loss_reason_id: "",
    create_followup: true,
  });
  const [stageDraft, setStageDraft] = useState(lead.stage_id || "");
  const [lossDraft, setLossDraft] = useState(lead.loss_reason_id || "");
  const [oppDraft, setOppDraft] = useState({
    expected_value: String(lead.expected_value || ""),
    probability: String(lead.probability || ""),
    stage_id: lead.stage_id || "",
    expected_close_date: "",
    title: lead.company_name || lead.full_name,
    competitor: lead.competitor || "",
  });
  const [partyKind, setPartyKind] = useState("customer");
  const [taskDraft, setTaskDraft] = useState({ title: "", due_at: "", priority: lead.priority, notes: "" });
  const [scoreDraft, setScoreDraft] = useState({ band: effectiveBand(lead) || "warm", reason: "" });

  const userById = useMemo(() => new Map(users.map((user) => [user.id, user.display_name])), [users]);
  const userName = (id: string | null) => (id ? userById.get(id) || "—" : "—");
  const stageById = useMemo(() => new Map(stages.map((stage) => [stage.id, stage])), [stages]);
  const sourceById = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);
  const resultByCode = useMemo(() => new Map(results.map((row) => [row.code, row])), [results]);

  const load = useCallback(async () => {
    if (!db) return;
    setLoading(true); setError("");
    try {
      const [interactionResult, followResult, assignResult, activityResult, opportunityResult, partyResult] = await Promise.all([
        fetchAllRows<Interaction>(db.from("crm_interactions").select("*").eq("lead_id", lead.id).order("occurred_at", { ascending: false })),
        fetchAllRows<FollowUp>(db.from("crm_followups").select("*").eq("lead_id", lead.id).order("due_at", { ascending: false })),
        fetchAllRows<LeadAssignment>(db.from("crm_lead_assignments").select("*").eq("lead_id", lead.id).order("created_at", { ascending: false })),
        fetchAllRows<ActivityLog>(db.from("crm_activity_logs").select("*").eq("lead_id", lead.id).order("created_at", { ascending: false })),
        db.from("crm_opportunities").select("id,expected_value,probability,stage_id,expected_close_date,status,title,competitor").eq("lead_id", lead.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        lead.converted_party_id ? db.from("parties").select("party_code,name_ar").eq("id", lead.converted_party_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      setInteractions(interactionResult.data || []);
      setFollowups(followResult.data || []);
      setAssignments(assignResult.data || []);
      setActivity(activityResult.data || []);
      setParty((partyResult.data as { party_code: string; name_ar: string }) || null);
      if (opportunityResult.data) {
        const row = opportunityResult.data as Opportunity;
        setOppDraft((current) => ({
          ...current,
          expected_value: String(row.expected_value || ""),
          probability: String(row.probability || ""),
          stage_id: row.stage_id || current.stage_id,
          expected_close_date: row.expected_close_date || "",
          title: row.title || current.title,
          competitor: row.competitor || current.competitor,
        }));
      }
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setLoading(false); }
  }, [db, lead.id, lead.converted_party_id, language]);

  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<unknown>, message?: string) {
    setSaving(true); setError(""); setNotice("");
    try {
      await action();
      if (message) setNotice(message);
      await load();
      await onChanged();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setSaving(false); }
  }

  function logInteraction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.result_id) { setError(t.result); return; }
    void run(async () => {
      const { error: rpcError } = await db.rpc("crm_log_interaction", {
        p_lead_id: lead.id,
        p_interaction_type: draft.interaction_type,
        p_result_id: draft.result_id || null,
        p_occurred_at: draft.occurred_at ? new Date(draft.occurred_at).toISOString() : new Date().toISOString(),
        p_duration_minutes: draft.duration_minutes ? Number(draft.duration_minutes) : null,
        p_feedback: draft.feedback || null,
        p_customer_response: draft.customer_response || null,
        p_interested_products: draft.interested_products || null,
        p_needs: draft.needs || null,
        p_budget: draft.budget ? Number(draft.budget) : null,
        p_objections: draft.objections || null,
        p_next_step: draft.next_step || null,
        p_next_follow_up_at: draft.next_follow_up_at ? new Date(draft.next_follow_up_at).toISOString() : null,
        p_loss_reason_id: draft.loss_reason_id || null,
        p_create_followup: draft.create_followup,
      });
      if (rpcError) throw rpcError;
      setShowContact(false);
      setDraft((current) => ({ ...current, feedback: "", customer_response: "", needs: "", objections: "", next_step: "", budget: "", duration_minutes: "", next_follow_up_at: "" }));
    }, t.saved);
  }

  function moveStage(stageId: string) {
    const stage = stageById.get(stageId);
    if (!stage) return;
    if (stage.is_lost && !lossDraft) { setError(t.lostHint); return; }
    void run(async () => {
      const { error: rpcError } = await db.rpc("crm_move_lead_stage", {
        p_lead_id: lead.id, p_stage_id: stageId, p_note: null, p_loss_reason_id: lossDraft || null,
        p_expected_value: oppDraft.expected_value ? Number(oppDraft.expected_value) : null,
      });
      if (rpcError) throw rpcError;
      setStageDraft(stageId);
    }, t.saved);
  }

  function saveOpportunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const { error: rpcError } = await db.rpc("crm_upsert_opportunity", {
        p_lead_id: lead.id,
        p_expected_value: oppDraft.expected_value ? Number(oppDraft.expected_value) : null,
        p_probability: oppDraft.probability ? Number(oppDraft.probability) : null,
        p_stage_id: oppDraft.stage_id || null,
        p_expected_close_date: oppDraft.expected_close_date || null,
        p_title: oppDraft.title || null,
        p_competitor: oppDraft.competitor || null,
      });
      if (rpcError) throw rpcError;
    }, t.saved);
  }

  function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!taskDraft.due_at) return;
    void run(async () => {
      const { error: rpcError } = await db.rpc("crm_create_followup", {
        p_lead_id: lead.id,
        p_due_at: new Date(taskDraft.due_at).toISOString(),
        p_title: taskDraft.title || null,
        p_notes: taskDraft.notes || null,
        p_priority: taskDraft.priority,
        p_assigned_to: null,
      });
      if (rpcError) throw rpcError;
      setTaskDraft({ title: "", due_at: "", priority: lead.priority, notes: "" });
    }, t.saved);
  }

  function convert() {
    void run(async () => {
      const { data, error: rpcError } = await db.rpc("crm_convert_lead_to_party", { p_lead_id: lead.id, p_party_kind: partyKind });
      if (rpcError) throw rpcError;
      const created = (data as { created: boolean })?.created;
      setNotice(created ? `${t.convertDone} — ${(data as { party_code: string }).party_code}` : `${t.convertExisting} — ${(data as { party_code: string }).party_code}`);
    });
  }

  function overrideScore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const { error: rpcError } = await db.rpc("crm_set_lead_score", { p_lead_id: lead.id, p_band: scoreDraft.band, p_reason: scoreDraft.reason });
      if (rpcError) throw rpcError;
    }, t.saved);
  }

  const band = effectiveBand(lead);

  return <div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="catalog-modal wide document-detail-modal crm-file-modal" role="dialog" aria-modal="true" aria-label={t.profile}>
      <div className="document-detail-heading">
        <div>
          <span className="eyebrow">{lead.lead_number} · {sourceLabel(sourceById.get(lead.source_id || ""), ar)}</span>
          <h2>{lead.full_name}</h2>
          <p>{lead.company_name || "—"} · {lead.governorate || "—"} · {statusLabel(lead.status, t)}</p>
        </div>
        <div className="catalog-actions">
          {canEdit && isOpenLead(lead) && <button className="catalog-button" onClick={() => onEdit(lead)}><Pencil size={15}/>{t.editLead}</button>}
          <button className="catalog-button icon-only-action" onClick={onClose} aria-label={t.close} title={t.close}><X size={17}/></button>
        </div>
      </div>

      {error && <div className="auth-message error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}

      <div className="crm-file-summary">
        <article><span>{t.band}</span><strong className={`crm-pill crm-band-${band || "cold"}`}>{bandLabel(band, t)}</strong></article>
        <article><span>{t.score}</span><strong className="tabular">{Number(lead.score).toFixed(0)}</strong></article>
        <article><span>{t.stage}</span><strong>{stageLabel(stageById.get(lead.stage_id || ""), ar)}</strong></article>
        <article><span>{t.assignedTo}</span><strong>{userName(lead.assigned_to)}</strong></article>
        <article><span>{t.nextFollowUp}</span><strong>{lead.next_follow_up_at ? formatDate(lead.next_follow_up_at) : "—"}</strong></article>
        <article><span>{t.expectedValue}</span><strong className="tabular">{fmtMoney(lead.expected_value)}</strong></article>
        <article><span>{t.attempts}</span><strong>{lead.contact_attempts}</strong></article>
        <article><span>{t.priority}</span><strong>{priorityLabel(lead.priority, t)}</strong></article>
      </div>

      <div className="crm-file-columns">
        <section className="crm-file-section">
          <h3>{t.basics}</h3>
          <dl className="crm-detail-list">
            <div><dt>{t.phone}</dt><dd dir="ltr">{lead.phone || "—"}{lead.phone_alt ? ` / ${lead.phone_alt}` : ""}</dd></div>
            <div><dt>{t.email}</dt><dd dir="ltr">{lead.email || "—"}</dd></div>
            <div><dt>{t.city}</dt><dd>{[lead.governorate, lead.city, lead.address].filter(Boolean).join(" — ") || "—"}</dd></div>
            <div><dt>{t.businessActivity}</dt><dd>{[lead.business_activity, lead.activity_type, lead.industry].filter(Boolean).join(" · ") || "—"}</dd></div>
            <div><dt>{t.interestedProducts}</dt><dd>{lead.interested_products || "—"}</dd></div>
            <div><dt>{t.businessSize}</dt><dd>{lead.business_size || "—"}</dd></div>
            <div><dt>{t.contactPerson}</dt><dd>{[lead.contact_person, lead.contact_position].filter(Boolean).join(" — ") || "—"}</dd></div>
            <div><dt>{t.sourceUrl}</dt><dd dir="ltr">{lead.source_url || lead.social_url || lead.website || "—"}</dd></div>
            <div><dt>{t.collectedBy}</dt><dd>{userName(lead.collected_by)} · {formatDate(lead.collected_at)}</dd></div>
            <div><dt>{t.competitor}</dt><dd>{lead.competitor || "—"}</dd></div>
            <div className="full"><dt>{t.notes}</dt><dd>{lead.notes || "—"}</dd></div>
          </dl>
          {lead.converted_party_id && <div className="crm-converted-banner">
            <BadgeCheck size={16}/>
            <div><strong>{t.convertedTo}</strong><small>{party ? `${shortDocumentNumber(party.party_code)} · ${party.name_ar}` : t.viewParty}</small></div>
          </div>}
        </section>

        <section className="crm-file-section">
          <h3>{t.stage}</h3>
          <div className="crm-stage-row">
            <select value={stageDraft} disabled={!canInteract || !isOpenLead(lead)} onChange={(event) => { setStageDraft(event.target.value); moveStage(event.target.value); }}>
              {stages.filter((stage) => stage.is_active).map((stage) => <option key={stage.id} value={stage.id}>{ar ? stage.name_ar : stage.name_en || stage.name_ar}</option>)}
            </select>
            <select value={lossDraft} disabled={!canInteract || !isOpenLead(lead)} onChange={(event) => setLossDraft(event.target.value)}>
              <option value="">{t.lossReason}</option>
              {lossReasons.filter((reason) => reason.is_active).map((reason) => <option key={reason.id} value={reason.id}>{ar ? reason.name_ar : reason.name_en || reason.name_ar}</option>)}
            </select>
          </div>

          <h3>{t.opportunity}</h3>
          <form className="catalog-form crm-opportunity-form" onSubmit={saveOpportunity}>
            <label>{t.value}<MoneyInput suffix="" type="number" min="0" step="0.01" value={oppDraft.expected_value} onChange={(event) => setOppDraft((current) => ({ ...current, expected_value: event.target.value }))} disabled={!canInteract}/></label>
            <label>{t.probability}<input type="number" min="0" max="100" value={oppDraft.probability} onChange={(event) => setOppDraft((current) => ({ ...current, probability: event.target.value }))} disabled={!canInteract}/></label>
            <label>{t.closeDate}<DateInput type="date" value={oppDraft.expected_close_date} onChange={(event) => setOppDraft((current) => ({ ...current, expected_close_date: event.target.value }))} disabled={!canInteract}/></label>
            <label>{t.competitor}<input value={oppDraft.competitor} onChange={(event) => setOppDraft((current) => ({ ...current, competitor: event.target.value }))} disabled={!canInteract}/></label>
            {canInteract && <button className="catalog-button primary" disabled={saving}><Target size={15}/>{t.saveOpportunity}</button>}
          </form>

          {canScore && <form className="catalog-form crm-score-form" onSubmit={overrideScore}>
            <label>{t.overrideBand}
              <select value={scoreDraft.band} onChange={(event) => setScoreDraft((current) => ({ ...current, band: event.target.value }))}>
                <option value="hot">{t.hot}</option><option value="warm">{t.warm}</option><option value="cold">{t.cold}</option>
              </select>
            </label>
            <label>{t.overrideReason}<input value={scoreDraft.reason} onChange={(event) => setScoreDraft((current) => ({ ...current, reason: event.target.value }))}/></label>
            <button className="catalog-button" disabled={saving || !scoreDraft.reason.trim()}><Star size={15}/>{t.scoreOverride}</button>
            {lead.score_override_reason && <p className="crm-muted">{lead.score_override_reason}</p>}
          </form>}

          {canConvert && !lead.converted_party_id && isOpenLead(lead) && <div className="crm-convert-box">
            <div><strong>{t.convertTitle}</strong><small>{t.convertHint}</small></div>
            <div className="crm-stage-row">
              <select value={partyKind} onChange={(event) => setPartyKind(event.target.value)}>
                <option value="customer">{t.customer}</option><option value="supplier">{t.supplier}</option>
                <option value="both">{t.both}</option><option value="subcontractor">{t.subcontractor}</option>
              </select>
              <button className="catalog-button primary" disabled={saving} onClick={convert}><UserRoundCheck size={15}/>{t.convert}</button>
            </div>
          </div>}
        </section>
      </div>

      <section className="crm-file-section">
        <div className="crm-panel-head">
          <h3><History size={15}/> {t.history} ({interactions.length})</h3>
          {canInteract && isOpenLead(lead) && <button className="catalog-button primary" onClick={() => setShowContact((value) => !value)}><Phone size={15}/>{t.logContact}</button>}
        </div>

        {showContact && <form className="catalog-form crm-contact-form" onSubmit={logInteraction}>
          <label>{t.interactionType}
            <select value={draft.interaction_type} onChange={(event) => setDraft((current) => ({ ...current, interaction_type: event.target.value }))}>
              {["call", "whatsapp", "email", "meeting", "visit", "other"].map((type) =>
                <option key={type} value={type}>{interactionTypeLabel(type, t)}</option>)}
            </select>
          </label>
          <label>{t.result}
            <PlaceholderSelect value={draft.result_id} hint={t.result} onChange={(event) => setDraft((current) => ({ ...current, result_id: event.target.value }))}>
              {results.filter((row) => row.is_active).map((row) => <option key={row.id} value={row.id}>{ar ? row.name_ar : row.name_en || row.name_ar}</option>)}
            </PlaceholderSelect>
          </label>
          <label>{t.occurredAt}<input type="datetime-local" value={draft.occurred_at} onChange={(event) => setDraft((current) => ({ ...current, occurred_at: event.target.value }))}/></label>
          <label>{t.duration}<input type="number" min="0" value={draft.duration_minutes} onChange={(event) => setDraft((current) => ({ ...current, duration_minutes: event.target.value }))}/></label>
          <label>{t.feedback}<input value={draft.feedback} onChange={(event) => setDraft((current) => ({ ...current, feedback: event.target.value }))}/></label>
          <label>{t.response}<input value={draft.customer_response} onChange={(event) => setDraft((current) => ({ ...current, customer_response: event.target.value }))}/></label>
          <label>{t.interestedProducts}<input value={draft.interested_products} onChange={(event) => setDraft((current) => ({ ...current, interested_products: event.target.value }))}/></label>
          <label>{t.needs}<input value={draft.needs} onChange={(event) => setDraft((current) => ({ ...current, needs: event.target.value }))}/></label>
          <label>{t.budget}<MoneyInput suffix="" type="number" min="0" step="0.01" value={draft.budget} onChange={(event) => setDraft((current) => ({ ...current, budget: event.target.value }))}/></label>
          <label>{t.objections}<input value={draft.objections} onChange={(event) => setDraft((current) => ({ ...current, objections: event.target.value }))}/></label>
          <label>{t.nextStep}<input value={draft.next_step} onChange={(event) => setDraft((current) => ({ ...current, next_step: event.target.value }))}/></label>
          <label>{t.nextFollowUp}<input type="datetime-local" value={draft.next_follow_up_at} onChange={(event) => setDraft((current) => ({ ...current, next_follow_up_at: event.target.value }))}/></label>
          <label>{t.lossReason}
            <select value={draft.loss_reason_id} onChange={(event) => setDraft((current) => ({ ...current, loss_reason_id: event.target.value }))}>
              <option value="">—</option>
              {lossReasons.filter((reason) => reason.is_active).map((reason) => <option key={reason.id} value={reason.id}>{ar ? reason.name_ar : reason.name_en || reason.name_ar}</option>)}
            </select>
          </label>
          <label className="crm-inline-check"><input type="checkbox" checked={draft.create_followup} onChange={(event) => setDraft((current) => ({ ...current, create_followup: event.target.checked }))}/>{t.createFollowUp}</label>
          <div className="catalog-form-actions">
            <button type="button" className="catalog-button" onClick={() => setShowContact(false)}>{t.cancel}</button>
            <button type="submit" className="catalog-button primary" disabled={saving}><Check size={15}/>{t.save}</button>
          </div>
        </form>}

        <ol className="crm-timeline">
          {interactions.map((row) => <li key={row.id}>
            <header>
              <strong>{interactionTypeLabel(row.interaction_type, t)}</strong>
              <span className={`crm-pill crm-outcome-${row.outcome_group || "contacted"}`}>{resultByCode.get(row.result_code || "") ? (ar ? resultByCode.get(row.result_code || "")?.name_ar : resultByCode.get(row.result_code || "")?.name_en) : row.result_code || "—"}</span>
              <small>{formatDate(row.occurred_at)} · {userName(row.created_by)}</small>
            </header>
            <dl>
              {row.feedback && <div><dt>{t.feedback}</dt><dd>{row.feedback}</dd></div>}
              {row.customer_response && <div><dt>{t.response}</dt><dd>{row.customer_response}</dd></div>}
              {row.needs && <div><dt>{t.needs}</dt><dd>{row.needs}</dd></div>}
              {row.objections && <div><dt>{t.objections}</dt><dd>{row.objections}</dd></div>}
              {row.next_step && <div><dt>{t.nextStep}</dt><dd>{row.next_step}</dd></div>}
              {row.budget ? <div><dt>{t.budget}</dt><dd className="tabular">{fmtMoney(row.budget)}</dd></div> : null}
              {row.next_follow_up_at && <div><dt>{t.nextFollowUp}</dt><dd>{formatDate(row.next_follow_up_at)}</dd></div>}
            </dl>
          </li>)}
        </ol>
        {!interactions.length && <div className="empty-state">{t.noHistory}</div>}
      </section>

      <div className="crm-file-columns">
        <section className="crm-file-section">
          <h3><CalendarClock size={15}/> {t.tasksTitle} ({followups.filter((task) => task.status === "open").length})</h3>
          {canInteract && isOpenLead(lead) && <form className="catalog-form crm-task-form" onSubmit={createTask}>
            <label>{t.taskTitle}<input value={taskDraft.title} onChange={(event) => setTaskDraft((current) => ({ ...current, title: event.target.value }))}/></label>
            <label>{t.due}<input type="datetime-local" required value={taskDraft.due_at} onChange={(event) => setTaskDraft((current) => ({ ...current, due_at: event.target.value }))}/></label>
            <label>{t.priority}
              <select value={taskDraft.priority} onChange={(event) => setTaskDraft((current) => ({ ...current, priority: event.target.value }))}>
                <option value="low">{t.priorityLow}</option><option value="normal">{t.priorityNormal}</option>
                <option value="high">{t.priorityHigh}</option><option value="urgent">{t.priorityUrgent}</option>
              </select>
            </label>
            <button className="catalog-button" disabled={saving}>{t.add}</button>
          </form>}
          <ul className="crm-task-list">
            {followups.map((task) => <li key={task.id} className={task.status === "open" && new Date(task.due_at).getTime() < Date.now() ? "late" : ""}>
              <div><strong>{task.title}</strong><small>{formatDate(task.due_at)} · {userName(task.assigned_to)}</small></div>
              <span className={`crm-pill crm-priority-${task.priority}`}>{priorityLabel(task.priority, t)}</span>
              {task.status === "open" && canInteract && <button className="catalog-button" disabled={saving} onClick={() => void run(async () => {
                const { error: rpcError } = await db.rpc("crm_complete_followup", { p_followup_id: task.id, p_outcome: null, p_cancel: false });
                if (rpcError) throw rpcError;
              }, t.completed)}>{t.complete}</button>}
              {task.status !== "open" && <span className="stock-pill">{task.status === "done" ? t.completed : t.cancelTask}</span>}
            </li>)}
          </ul>
          {!followups.length && <div className="empty-state">{t.noTasks}</div>}
        </section>

        <section className="crm-file-section">
          <h3><ArrowRightLeft size={15}/> {t.activity}</h3>
          <ul className="crm-activity">
            {activity.map((row) => <li key={row.id}>
              <strong>{activityLabel(row.action, language)}</strong>
              <small>{formatDate(row.created_at)} · {userName(row.actor_id)}</small>
            </li>)}
          </ul>
          <h3>{t.assignedTo}</h3>
          <ul className="crm-activity">
            {assignments.map((row) => <li key={row.id}>
              <strong>{userName(row.assigned_to)}</strong>
              <small>{formatDate(row.created_at)} · {row.method}{row.note ? ` · ${row.note}` : ""}</small>
            </li>)}
          </ul>
        </section>
      </div>

      {loading && <div className="empty-state">{t.loading}</div>}
    </div>
  </div>;
}

function activityLabel(action: string, language: Language): string {
  const map: Record<string, { ar: string; en: string }> = {
    "crm.lead.created": { ar: "إنشاء العميل المحتمل", en: "Lead created" },
    "crm.lead.updated": { ar: "تعديل بيانات العميل", en: "Lead updated" },
    "crm.lead.assigned": { ar: "إسناد العميل لموظف", en: "Lead assigned" },
    "crm.lead.stage_changed": { ar: "تغيير مرحلة الصفقة", en: "Stage changed" },
    "crm.interaction.logged": { ar: "تسجيل محاولة تواصل", en: "Interaction logged" },
    "crm.followup.created": { ar: "إنشاء مهمة متابعة", en: "Follow-up created" },
    "crm.followup.completed": { ar: "إتمام مهمة متابعة", en: "Follow-up completed" },
    "crm.lead.score_overridden": { ar: "تعديل تقييم العميل", en: "Score overridden" },
    "crm.lead.marked_duplicate": { ar: "تعليم العميل كمكرر", en: "Marked as duplicate" },
    "crm.lead.converted": { ar: "تحويل العميل إلى طرف", en: "Converted to party" },
    "crm.opportunity.saved": { ar: "حفظ الفرصة البيعية", en: "Opportunity saved" },
  };
  const row = map[action];
  if (!row) return action;
  return language === "ar" ? row.ar : row.en;
}
