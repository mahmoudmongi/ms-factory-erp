import { useMemo, useState } from "react";
import { GripVertical, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";
import { formatDate } from "../../lib/format";
import { fmtMoney } from "../../lib/money";
import { bandLabel, effectiveBand, priorityLabel, sourceLabel, words, type Lead, type LeadSource, type LossReason, type PipelineStage, type StaffUser } from "./crmShared";

type Props = {
  language: Language; leads: Lead[]; stages: PipelineStage[]; lossReasons: LossReason[];
  sourceById: Map<string, LeadSource>; userById: Map<string, StaffUser>; canMove: boolean;
  onOpen: (leadId: string) => void; onChanged: () => void | Promise<void>;
};

export default function PipelineBoard({ language, leads, stages, lossReasons, sourceById, userById, canMove, onOpen, onChanged }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const [dragging, setDragging] = useState<string>("");
  const [pending, setPending] = useState<{ leadId: string; stageId: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const activeStages = useMemo(() => stages.filter((stage) => stage.is_active).sort((a, b) => a.sort_order - b.sort_order), [stages]);
  const byStage = useMemo(() => {
    const map = new Map<string, Lead[]>();
    for (const stage of activeStages) map.set(stage.id, []);
    for (const lead of leads) {
      if (!lead.stage_id) continue;
      if (!map.has(lead.stage_id)) continue;
      map.get(lead.stage_id)!.push(lead);
    }
    for (const [, rows] of map) rows.sort((a, b) => Number(b.expected_value) - Number(a.expected_value));
    return map;
  }, [activeStages, leads]);

  const columnValue = (stageId: string) => (byStage.get(stageId) || []).reduce((sum, lead) => sum + Number(lead.expected_value || 0), 0);

  async function move(leadId: string, stageId: string, lossReasonId: string | null) {
    setBusy(true); setError("");
    try {
      const { error: rpcError } = await db.rpc("crm_move_lead_stage", {
        p_lead_id: leadId, p_stage_id: stageId, p_note: null, p_loss_reason_id: lossReasonId, p_expected_value: null,
      });
      if (rpcError) throw rpcError;
      setPending(null);
      setReason("");
      await onChanged();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setBusy(false); }
  }

  function drop(stage: PipelineStage) {
    if (!dragging || !canMove) return;
    const lead = leads.find((item) => item.id === dragging);
    setDragging("");
    if (!lead || lead.stage_id === stage.id) return;
    if (stage.is_lost && !lead.loss_reason_id) { setPending({ leadId: lead.id, stageId: stage.id }); return; }
    void move(lead.id, stage.id, lead.loss_reason_id);
  }

  return <div className="crm-pipeline">
    {error && <div className="auth-message error" role="alert">{error}</div>}
    {pending && <div className="crm-pending-move" role="alert">
      <strong>{t.lostHint}</strong>
      <select value={reason} onChange={(event) => setReason(event.target.value)}>
        <option value="">{t.lossReason}</option>
        {lossReasons.filter((row) => row.is_active).map((row) => <option key={row.id} value={row.id}>{ar ? row.name_ar : row.name_en || row.name_ar}</option>)}
      </select>
      <button className="catalog-button primary" disabled={!reason || busy} onClick={() => void move(pending.leadId, pending.stageId, reason)}>{t.save}</button>
      <button className="catalog-button icon-only-action" onClick={() => setPending(null)} aria-label={t.cancel}><X size={15}/></button>
    </div>}
    <div className="crm-board">
      {activeStages.map((stage) => <section key={stage.id} className={`crm-column ${stage.is_won ? "is-won" : stage.is_lost ? "is-lost" : ""}`}
        onDragOver={(event) => { if (canMove) event.preventDefault(); }} onDrop={() => drop(stage)}>
        <header style={stage.color ? { borderTopColor: stage.color } : undefined}>
          <strong>{ar ? stage.name_ar : stage.name_en || stage.name_ar}</strong>
          <span className="crm-column-meta">{(byStage.get(stage.id) || []).length} · {fmtMoney(columnValue(stage.id))}</span>
        </header>
        <div className="crm-column-body">
          {(byStage.get(stage.id) || []).map((lead) => <article key={lead.id} className="crm-card" draggable={canMove}
            onDragStart={() => setDragging(lead.id)} onDragEnd={() => setDragging("")} onClick={() => onOpen(lead.id)}>
            <header>
              <span className="crm-drag-handle" aria-hidden="true"><GripVertical size={13}/></span>
              <strong>{lead.company_name || lead.full_name}</strong>
              <span className={`crm-pill crm-band-${effectiveBand(lead) || "cold"}`}>{bandLabel(effectiveBand(lead), t)}</span>
            </header>
            <p>{lead.full_name}</p>
            <dl>
              <div><dt>{t.expectedValue}</dt><dd className="tabular">{fmtMoney(lead.expected_value)}</dd></div>
              <div><dt>{t.assignedTo}</dt><dd>{lead.assigned_to ? userById.get(lead.assigned_to)?.display_name || "—" : "—"}</dd></div>
              <div><dt>{t.lastContact}</dt><dd>{lead.last_contact_at ? formatDate(lead.last_contact_at) : "—"}</dd></div>
              <div><dt>{t.nextFollowUp}</dt><dd>{lead.next_follow_up_at ? formatDate(lead.next_follow_up_at) : "—"}</dd></div>
            </dl>
            <footer>
              <span className="crm-muted">{sourceLabel(sourceById.get(lead.source_id || ""), ar)}</span>
              {lead.priority !== "normal" && <span className={`crm-pill crm-priority-${lead.priority}`}>{priorityLabel(lead.priority, t)}</span>}
            </footer>
          </article>)}
          {!(byStage.get(stage.id) || []).length && <div className="crm-column-empty">—</div>}
        </div>
      </section>)}
    </div>
  </div>;
}
