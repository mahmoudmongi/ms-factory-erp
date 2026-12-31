import { useState } from "react";
import { Plus, Save, Trash2, UserPlus } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";
import { words, type CrmSettings, type InteractionResult, type LeadSource, type LossReason, type PipelineStage, type ScoringRule, type StaffUser, type TeamMember } from "./crmShared";

type Props = {
  language: Language; organizationId: string; branchId: string; sources: LeadSource[]; stages: PipelineStage[];
  lossReasons: LossReason[]; results: InteractionResult[]; rules: ScoringRule[]; team: TeamMember[]; users: StaffUser[];
  settings: CrmSettings | null; onChanged: () => void | Promise<void>;
};

type CatalogKey = "sources" | "stages" | "losses" | "results" | "scoring";

export default function CrmSettingsPanel({ language, organizationId, branchId, sources, stages, lossReasons, results, rules, team, users, settings, onChanged }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const [tab, setTab] = useState<CatalogKey>("sources");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [general, setGeneral] = useState({
    hot_threshold: String(settings?.hot_threshold ?? 70),
    warm_threshold: String(settings?.warm_threshold ?? 40),
    stale_days: String(settings?.stale_days ?? 14),
    followup_overdue_hours: String(settings?.followup_overdue_hours ?? 24),
    auto_assign_enabled: !!settings?.auto_assign_enabled,
  });
  const [newRow, setNewRow] = useState<Record<string, string>>({ code: "", name_ar: "", name_en: "", weight: "0", outcome_group: "contacted" });
  const [member, setMember] = useState({ user_id: "", regions: "", specialties: "", max_open_leads: "50" });

  async function run(action: () => Promise<unknown>, message?: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await action();
      if (message) setNotice(message);
      await onChanged();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setBusy(false); }
  }

  function updateRow(table: string, id: string, patch: Record<string, unknown>) {
    void run(async () => {
      const { error: updateError } = await db.from(table).update(patch).eq("id", id);
      if (updateError) throw updateError;
    }, t.saved);
  }

  function addRow(table: string, payload: Record<string, unknown>) {
    void run(async () => {
      const { error: insertError } = await db.from(table).insert({ ...payload, organization_id: organizationId });
      if (insertError) throw insertError;
      setNewRow({ code: "", name_ar: "", name_en: "", weight: "0", outcome_group: "contacted" });
    }, t.saved);
  }

  function saveSettings() {
    void run(async () => {
      const payload = {
        organization_id: organizationId,
        hot_threshold: Number(general.hot_threshold),
        warm_threshold: Number(general.warm_threshold),
        stale_days: Number(general.stale_days),
        followup_overdue_hours: Number(general.followup_overdue_hours),
        auto_assign_enabled: general.auto_assign_enabled,
        updated_at: new Date().toISOString(),
      };
      const { error: upsertError } = await db.from("crm_settings").upsert(payload, { onConflict: "organization_id" });
      if (upsertError) throw upsertError;
    }, t.saved);
  }

  function addMember() {
    if (!member.user_id) return;
    void run(async () => {
      const { error: insertError } = await db.from("crm_team_members").insert({
        organization_id: organizationId,
        branch_id: branchId,
        user_id: member.user_id,
        regions: member.regions.split(/[,;]+/).map((value) => value.trim()).filter(Boolean),
        specialties: member.specialties.split(/[,;]+/).map((value) => value.trim()).filter(Boolean),
        max_open_leads: Number(member.max_open_leads) || 50,
      });
      if (insertError) throw insertError;
      setMember({ user_id: "", regions: "", specialties: "", max_open_leads: "50" });
    }, t.saved);
  }

  const tabs: { key: CatalogKey; label: string }[] = [
    { key: "sources", label: t.settingsSources },
    { key: "stages", label: t.settingsStages },
    { key: "losses", label: t.settingsLosses },
    { key: "results", label: t.settingsResults },
    { key: "scoring", label: t.settingsScoring },
  ];

  return <div className="crm-settings">
    {error && <div className="auth-message error" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}

    <div className="inventory-tabs crm-subtabs">
      {tabs.map((item) => <button key={item.key} className={tab === item.key ? "selected" : ""} onClick={() => setTab(item.key)}>{item.label}</button>)}
    </div>

    <div className="crm-settings-add">
      <input placeholder={t.code} value={newRow.code} onChange={(event) => setNewRow((current) => ({ ...current, code: event.target.value }))}/>
      <input placeholder={t.nameAr} value={newRow.name_ar} onChange={(event) => setNewRow((current) => ({ ...current, name_ar: event.target.value }))}/>
      <input placeholder={t.nameEn} value={newRow.name_en} onChange={(event) => setNewRow((current) => ({ ...current, name_en: event.target.value }))}/>
      {tab === "scoring" && <input type="number" min="0" max="100" placeholder={t.weight} value={newRow.weight} onChange={(event) => setNewRow((current) => ({ ...current, weight: event.target.value }))}/>}
      {tab === "results" && <select value={newRow.outcome_group} onChange={(event) => setNewRow((current) => ({ ...current, outcome_group: event.target.value }))}>
        {["no_answer", "contacted", "interested", "quotation", "negotiation", "won", "lost", "follow_up"].map((group) => <option key={group} value={group}>{group}</option>)}
      </select>}
      <button className="catalog-button primary" disabled={busy || !newRow.code.trim() || !newRow.name_ar.trim()}
        onClick={() => addRow(catalogTable(tab), {
          code: newRow.code.trim(), name_ar: newRow.name_ar.trim(), name_en: newRow.name_en.trim() || null,
          ...(tab === "scoring" ? { weight: Number(newRow.weight) || 0 } : {}),
          ...(tab === "results" ? { outcome_group: newRow.outcome_group } : {}),
        })}><Plus size={15}/>{t.add}</button>
    </div>

    <div className="panel catalog-table-panel"><div className="table-wrap"><table>
      <thead><tr><th>{t.code}</th><th>{t.nameAr}</th><th>{t.nameEn}</th>{tab === "scoring" && <th>{t.weight}</th>}{tab === "results" && <th>{t.outcomeGroup}</th>}{tab === "stages" && <><th>{t.isWon}</th><th>{t.isLost}</th></>}<th>{t.active}</th></tr></thead>
      <tbody>
        {(tab === "sources" ? sources : tab === "stages" ? stages : tab === "losses" ? lossReasons : tab === "results" ? results : rules).map((row) => <tr key={row.id}>
          <td data-label={t.code} className="document-number">{row.code}</td>
          <td data-label={t.nameAr}><input defaultValue={row.name_ar} onBlur={(event) => { if (event.target.value !== row.name_ar) updateRow(catalogTable(tab), row.id, { name_ar: event.target.value }); }}/></td>
          <td data-label={t.nameEn}><input defaultValue={row.name_en || ""} onBlur={(event) => { if (event.target.value !== (row.name_en || "")) updateRow(catalogTable(tab), row.id, { name_en: event.target.value || null }); }}/></td>
          {tab === "scoring" && <td data-label={t.weight}><input type="number" min="0" max="100" defaultValue={(row as ScoringRule).weight} onBlur={(event) => updateRow("crm_scoring_rules", row.id, { weight: Number(event.target.value) || 0 })}/></td>}
          {tab === "results" && <td data-label={t.outcomeGroup}>{(row as InteractionResult).outcome_group}</td>}
          {tab === "stages" && <>
            <td data-label={t.isWon}><input type="checkbox" checked={(row as PipelineStage).is_won} onChange={(event) => updateRow("crm_pipeline_stages", row.id, { is_won: event.target.checked, is_lost: event.target.checked ? false : (row as PipelineStage).is_lost })}/></td>
            <td data-label={t.isLost}><input type="checkbox" checked={(row as PipelineStage).is_lost} onChange={(event) => updateRow("crm_pipeline_stages", row.id, { is_lost: event.target.checked, is_won: event.target.checked ? false : (row as PipelineStage).is_won })}/></td>
          </>}
          <td data-label={t.active}><input type="checkbox" checked={row.is_active} onChange={(event) => updateRow(catalogTable(tab), row.id, { is_active: event.target.checked })}/></td>
        </tr>)}
      </tbody>
    </table></div></div>

    <div className="crm-file-columns">
      <section className="crm-file-section">
        <h3>{t.settingsGeneral}</h3>
        <div className="catalog-form crm-form-grid">
          <label>{t.hotThreshold}<input type="number" min="0" max="100" value={general.hot_threshold} onChange={(event) => setGeneral((current) => ({ ...current, hot_threshold: event.target.value }))}/></label>
          <label>{t.warmThreshold}<input type="number" min="0" max="100" value={general.warm_threshold} onChange={(event) => setGeneral((current) => ({ ...current, warm_threshold: event.target.value }))}/></label>
          <label>{t.staleDays}<input type="number" min="1" max="365" value={general.stale_days} onChange={(event) => setGeneral((current) => ({ ...current, stale_days: event.target.value }))}/></label>
          <label>{t.overdueHours}<input type="number" min="0" max="720" value={general.followup_overdue_hours} onChange={(event) => setGeneral((current) => ({ ...current, followup_overdue_hours: event.target.value }))}/></label>
          <label className="crm-inline-check"><input type="checkbox" checked={general.auto_assign_enabled} onChange={(event) => setGeneral((current) => ({ ...current, auto_assign_enabled: event.target.checked }))}/>{t.autoAssign}</label>
          <div className="catalog-form-actions"><button className="catalog-button primary" disabled={busy} onClick={saveSettings}><Save size={15}/>{t.save}</button></div>
        </div>
      </section>

      <section className="crm-file-section">
        <h3>{t.teamRoster}</h3>
        <div className="crm-settings-add">
          <select value={member.user_id} onChange={(event) => setMember((current) => ({ ...current, user_id: event.target.value }))}>
            <option value="">{ar ? "اختر موظفاً" : "Pick an employee"}</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.display_name}</option>)}
          </select>
          <input placeholder={t.regions} value={member.regions} onChange={(event) => setMember((current) => ({ ...current, regions: event.target.value }))}/>
          <input placeholder={t.specialties} value={member.specialties} onChange={(event) => setMember((current) => ({ ...current, specialties: event.target.value }))}/>
          <input type="number" min="1" max="5000" placeholder={t.maxOpen} value={member.max_open_leads} onChange={(event) => setMember((current) => ({ ...current, max_open_leads: event.target.value }))}/>
          <button className="catalog-button" disabled={busy || !member.user_id} onClick={addMember}><UserPlus size={15}/>{t.addMember}</button>
        </div>
        <ul className="crm-activity">
          {team.map((row) => <li key={row.id}>
            <strong>{users.find((user) => user.id === row.user_id)?.display_name || row.user_id}</strong>
            <small>{row.regions.join(" · ") || "—"} · {row.specialties.join(" · ") || "—"} · {t.maxOpen}: {row.max_open_leads}</small>
            <div className="catalog-actions">
              <label className="crm-inline-check"><input type="checkbox" checked={row.is_available} onChange={(event) => updateRow("crm_team_members", row.id, { is_available: event.target.checked })}/>{row.is_available ? t.available : t.unavailable}</label>
              <button className="catalog-button icon-only-action" title={t.delete} aria-label={t.delete} disabled={busy} onClick={() => void run(async () => {
                const { error: deleteError } = await db.from("crm_team_members").delete().eq("id", row.id);
                if (deleteError) throw deleteError;
              })}><Trash2 size={14}/></button>
            </div>
          </li>)}
        </ul>
      </section>
    </div>
  </div>;
}

function catalogTable(tab: CatalogKey): string {
  switch (tab) {
    case "sources": return "crm_lead_sources";
    case "stages": return "crm_pipeline_stages";
    case "losses": return "crm_loss_reasons";
    case "results": return "crm_interaction_results";
    default: return "crm_scoring_rules";
  }
}
