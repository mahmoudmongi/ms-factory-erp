import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Save, Search, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError, localDateString } from "../../lib/erp";
import DateInput from "../../components/DateInput";
import FormNotes from "../../components/FormNotes";
import MoneyInput from "../../components/MoneyInput";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import { statusLabel, words, type DuplicateCandidate, type Lead, type LeadSource } from "./crmShared";

type Props = {
  language: Language; organizationId: string; branchId: string; sources: LeadSource[];
  lead?: Lead | null; onClose: () => void; onSaved: (leadId: string) => void | Promise<void>;
};

export default function LeadFormModal({ language, organizationId, branchId, sources, lead, onClose, onSaved }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const [draft, setDraft] = useState({
    full_name: lead?.full_name || "",
    company_name: lead?.company_name || "",
    phone: lead?.phone || "",
    phone_alt: lead?.phone_alt || "",
    email: lead?.email || "",
    governorate: lead?.governorate || "",
    city: lead?.city || "",
    address: lead?.address || "",
    business_activity: lead?.business_activity || "",
    activity_type: lead?.activity_type || "",
    industry: lead?.industry || "",
    interested_products: lead?.interested_products || "",
    business_size: lead?.business_size || "",
    contact_person: lead?.contact_person || "",
    contact_position: lead?.contact_position || "",
    social_url: lead?.social_url || "",
    website: lead?.website || "",
    source_id: lead?.source_id || "",
    source_url: lead?.source_url || "",
    collected_at: lead?.collected_at || localDateString(),
    notes: lead?.notes || "",
    priority: lead?.priority || "normal",
    expected_value: lead ? String(lead.expected_value) : "",
    competitor: lead?.competitor || "",
  });
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function patch(value: Partial<typeof draft>) {
    setDraft((current) => ({ ...current, ...value }));
  }

  async function findDuplicates() {
    if (!db || !draft.full_name.trim()) return [] as DuplicateCandidate[];
    setChecking(true);
    try {
      const { data, error: rpcError } = await db.rpc("crm_check_lead_duplicate", {
        p_organization_id: organizationId,
        p_full_name: draft.full_name.trim(),
        p_company_name: draft.company_name.trim() || null,
        p_phone: draft.phone.trim() || null,
        p_email: draft.email.trim() || null,
        p_exclude_lead_id: lead?.id || null,
      });
      if (rpcError) throw rpcError;
      const rows = (data || []) as DuplicateCandidate[];
      setDuplicates(rows.filter((row) => Number(row.match_score) >= 60));
      return rows;
    } catch (cause) {
      setError(getDatabaseError(cause, language));
      return [] as DuplicateCandidate[];
    } finally { setChecking(false); }
  }

  const duplicateTimer = useRef<number | null>(null);
  useEffect(() => {
    if (lead) return;
    const name = draft.full_name.trim();
    const phone = draft.phone.trim();
    if (name.length < 3 && phone.length < 7) { setDuplicates([]); return; }
    if (duplicateTimer.current) window.clearTimeout(duplicateTimer.current);
    duplicateTimer.current = window.setTimeout(() => { void findDuplicates(); }, 900);
    return () => { if (duplicateTimer.current) window.clearTimeout(duplicateTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.full_name, draft.company_name, draft.phone, draft.email, lead]);

  async function save(force: boolean) {
    if (!db) return;
    if (!draft.full_name.trim() || (!draft.phone.trim() && !draft.email.trim())) { setError(t.required); return; }
    setSaving(true); setError("");
    try {
      if (lead) {
        const { error: updateError } = await db.rpc("crm_update_lead", {
          p_lead_id: lead.id,
          p_full_name: draft.full_name.trim(),
          p_company_name: draft.company_name.trim() || null,
          p_phone: draft.phone.trim() || null,
          p_phone_alt: draft.phone_alt.trim() || null,
          p_email: draft.email.trim() || null,
          p_governorate: draft.governorate.trim() || null,
          p_city: draft.city.trim() || null,
          p_address: draft.address.trim() || null,
          p_business_activity: draft.business_activity.trim() || null,
          p_activity_type: draft.activity_type.trim() || null,
          p_industry: draft.industry.trim() || null,
          p_interested_products: draft.interested_products.trim() || null,
          p_business_size: draft.business_size.trim() || null,
          p_contact_person: draft.contact_person.trim() || null,
          p_contact_position: draft.contact_position.trim() || null,
          p_social_url: draft.social_url.trim() || null,
          p_website: draft.website.trim() || null,
          p_source_id: draft.source_id || null,
          p_source_url: draft.source_url.trim() || null,
          p_collected_at: draft.collected_at || null,
          p_notes: draft.notes.trim() || null,
          p_priority: draft.priority,
          p_expected_value: Number(draft.expected_value) || 0,
          p_competitor: draft.competitor.trim() || null,
        });
        if (updateError) throw updateError;
        await onSaved(lead.id);
        return;
      }

      const { data, error: createError } = await db.rpc("crm_create_lead", {
        p_organization_id: organizationId,
        p_branch_id: branchId,
        p_full_name: draft.full_name.trim(),
        p_company_name: draft.company_name.trim() || null,
        p_phone: draft.phone.trim() || null,
        p_phone_alt: draft.phone_alt.trim() || null,
        p_email: draft.email.trim() || null,
        p_governorate: draft.governorate.trim() || null,
        p_city: draft.city.trim() || null,
        p_address: draft.address.trim() || null,
        p_business_activity: draft.business_activity.trim() || null,
        p_activity_type: draft.activity_type.trim() || null,
        p_industry: draft.industry.trim() || null,
        p_interested_products: draft.interested_products.trim() || null,
        p_business_size: draft.business_size.trim() || null,
        p_contact_person: draft.contact_person.trim() || null,
        p_contact_position: draft.contact_position.trim() || null,
        p_social_url: draft.social_url.trim() || null,
        p_website: draft.website.trim() || null,
        p_source_id: draft.source_id || null,
        p_source_url: draft.source_url.trim() || null,
        p_collected_at: draft.collected_at || null,
        p_notes: draft.notes.trim() || null,
        p_priority: draft.priority,
        p_expected_value: Number(draft.expected_value) || 0,
        p_force: force,
      });
      if (createError) {
        if (String(createError.code) === "23505" && String(createError.message).startsWith("DUPLICATE:")) {
          await findDuplicates();
          setError("");
          return;
        }
        throw createError;
      }
      await onSaved(String(data));
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setSaving(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(false);
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="catalog-modal crm-lead-form" onSubmit={submit} role="dialog" aria-modal="true" aria-label={lead ? t.editLead : t.newLead}>
      <div className="crm-modal-head">
        <div><h2>{lead ? t.editLead : t.newLead}</h2><p>{lead ? shortNumber(lead.lead_number) : t.subtitle}</p></div>
        <button type="button" className="catalog-button icon-only-action" onClick={onClose} aria-label={t.close}><X size={17}/></button>
      </div>

      {error && <div className="auth-message error" role="alert">{error}</div>}

      <div className="catalog-form crm-form-grid">
        <label>{t.name}<input required value={draft.full_name} onChange={(event) => patch({ full_name: event.target.value })} onBlur={() => { if (!lead) void findDuplicates(); }}/></label>
        <label>{t.company}<input value={draft.company_name} onChange={(event) => patch({ company_name: event.target.value })} onBlur={() => { if (!lead) void findDuplicates(); }}/></label>
        <label>{t.phone}<input dir="ltr" inputMode="tel" value={draft.phone} onChange={(event) => patch({ phone: event.target.value })}/></label>
        <label>{t.phoneAlt}<input dir="ltr" inputMode="tel" value={draft.phone_alt} onChange={(event) => patch({ phone_alt: event.target.value })}/></label>
        <label>{t.email}<input dir="ltr" type="email" value={draft.email} onChange={(event) => patch({ email: event.target.value })}/></label>
        <label>{t.governorate}<input value={draft.governorate} onChange={(event) => patch({ governorate: event.target.value })}/></label>
        <label>{t.city}<input value={draft.city} onChange={(event) => patch({ city: event.target.value })}/></label>
        <label>{t.address}<input value={draft.address} onChange={(event) => patch({ address: event.target.value })}/></label>
        <label>{t.businessActivity}<input value={draft.business_activity} onChange={(event) => patch({ business_activity: event.target.value })}/></label>
        <label>{t.activityType}<input value={draft.activity_type} onChange={(event) => patch({ activity_type: event.target.value })}/></label>
        <label>{t.industry}<input value={draft.industry} onChange={(event) => patch({ industry: event.target.value })}/></label>
        <label>{t.interestedProducts}<input value={draft.interested_products} onChange={(event) => patch({ interested_products: event.target.value })}/></label>
        <label>{t.businessSize}<input value={draft.business_size} onChange={(event) => patch({ business_size: event.target.value })}/></label>
        <label>{t.contactPerson}<input value={draft.contact_person} onChange={(event) => patch({ contact_person: event.target.value })}/></label>
        <label>{t.contactPosition}<input value={draft.contact_position} onChange={(event) => patch({ contact_position: event.target.value })}/></label>
        <label>{t.socialUrl}<input dir="ltr" value={draft.social_url} onChange={(event) => patch({ social_url: event.target.value })}/></label>
        <label>{t.website}<input dir="ltr" value={draft.website} onChange={(event) => patch({ website: event.target.value })}/></label>
        <label>{t.source}
          <PlaceholderSelect value={draft.source_id} hint={t.allSources} onChange={(event) => patch({ source_id: event.target.value })}>
            {sources.filter((source) => source.is_active || source.id === draft.source_id).map((source) =>
              <option key={source.id} value={source.id}>{ar ? source.name_ar : source.name_en || source.name_ar}</option>)}
          </PlaceholderSelect>
        </label>
        <label>{t.sourceUrl}<input dir="ltr" value={draft.source_url} onChange={(event) => patch({ source_url: event.target.value })}/></label>
        <label>{t.collectedAt}<DateInput type="date" value={draft.collected_at} onChange={(event) => patch({ collected_at: event.target.value })}/></label>
        <label>{t.priority}
          <select value={draft.priority} onChange={(event) => patch({ priority: event.target.value })}>
            <option value="low">{t.priorityLow}</option><option value="normal">{t.priorityNormal}</option>
            <option value="high">{t.priorityHigh}</option><option value="urgent">{t.priorityUrgent}</option>
          </select>
        </label>
        <label>{t.expectedValue}<MoneyInput suffix="" type="number" min="0" step="0.01" placeholder="0.00" value={draft.expected_value} onChange={(event) => patch({ expected_value: event.target.value })}/></label>
        <label>{t.competitor}<input value={draft.competitor} onChange={(event) => patch({ competitor: event.target.value })}/></label>
        <FormNotes value={draft.notes} onChange={(notes) => patch({ notes })} label={t.notes} maxLength={2000}/>
      </div>

      {!!duplicates.length && <div className="crm-duplicate-panel" role="alert">
        <div className="crm-duplicate-head"><AlertTriangle size={16}/><div><strong>{t.duplicateTitle}</strong><small>{t.duplicateHint}</small></div></div>
        <div className="table-wrap"><table>
          <thead><tr><th>{t.number}</th><th>{t.name}</th><th>{t.company}</th><th>{t.phone}</th><th>{t.matchScore}</th><th>{t.matchedFields}</th><th>{t.status}</th></tr></thead>
          <tbody>{duplicates.map((row) => <tr key={row.lead_id}>
            <td className="document-number">{row.lead_number}</td><td>{row.full_name}</td><td>{row.company_name || "—"}</td>
            <td dir="ltr">{row.phone || row.email || "—"}</td><td className="tabular">{row.match_score}</td>
            <td>{matchedFieldLabels(row.matched_fields, ar)}</td><td>{statusLabel(row.status, t)}</td>
          </tr>)}</tbody>
        </table></div>
        {!lead && <button type="button" className="catalog-button" onClick={() => void save(true)} disabled={saving}>{t.duplicateForce}</button>}
      </div>}

      <div className="catalog-form-actions">
        <button type="button" className="catalog-button" onClick={() => void findDuplicates()} disabled={checking || saving}><Search size={15}/>{t.duplicateTitle}</button>
        <button type="button" className="catalog-button" onClick={onClose} disabled={saving}>{t.cancel}</button>
        <button type="submit" className="catalog-button primary" disabled={saving}>{saving ? t.saving : <><Save size={15}/>{t.save}</>}</button>
      </div>
    </form>
  </div>;
}

function matchedFieldLabels(raw: string | null, ar: boolean) {
  const labels: Record<string, string> = ar
    ? { phone: "الهاتف", email: "البريد", company: "الشركة", name: "الاسم" }
    : { phone: "Phone", email: "Email", company: "Company", name: "Name" };
  const parts = (raw || "").split("·").map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts.map((part) => labels[part] || part).join(" · ") : "—";
}

function shortNumber(value: string) {
  return value.replace(/^CRM-0*/, "CRM-");
}
