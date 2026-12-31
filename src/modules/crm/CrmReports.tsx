import { useCallback, useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError, localDateString } from "../../lib/erp";
import { fmtMoney } from "../../lib/money";
import { downloadExcelFile } from "../../lib/export";
import DateInput from "../../components/DateInput";
import { words } from "./crmShared";

type Summary = {
  total: number; new_leads: number; assigned: number; contacted: number; interested: number; negotiations: number;
  won: number; lost: number; duplicates: number; converted: number; conversion_rate: number; pipeline_value: number;
  won_value: number; avg_cycle_days: number; followups_due: number; followups_overdue: number;
  hot_leads: number; warm_leads: number; cold_leads: number; unassigned: number;
};
type CollectorRow = { user_id: string; display_name: string; leads_added: number; with_phone: number; with_email: number; duplicates: number; converted: number; won: number; quality_score: number; top_source: string | null };
type TelesalesRow = { user_id: string; display_name: string; assigned: number; contacted: number; attempts: number; no_answer: number; interested: number; quotes: number; negotiations: number; won: number; lost: number; expected_value: number; won_value: number; avg_days_to_win: number; conversion_rate: number; followups_done: number; followups_overdue: number };
type SourceRow = { source_id: string; source_name: string; leads: number; duplicates: number; converted: number; won: number; conversion_rate: number; won_value: number; avg_score: number };
type LossRow = { reason_id: string; reason_name: string; lost_count: number; lost_value: number };

type Props = { language: Language; organizationId: string; branchId: string };

export default function CrmReports({ language, organizationId, branchId }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const monthStart = localDateString().slice(0, 7) + "-01";
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(localDateString());
  const [summary, setSummary] = useState<Summary | null>(null);
  const [collectors, setCollectors] = useState<CollectorRow[]>([]);
  const [telesales, setTelesales] = useState<TelesalesRow[]>([]);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [losses, setLosses] = useState<LossRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!db) return;
    setLoading(true); setError("");
    try {
      const args = { p_organization_id: organizationId, p_branch_id: branchId, p_from: from || null, p_to: to || null };
      const [summaryResult, collectorResult, telesalesResult, sourceResult, lossResult] = await Promise.all([
        db.rpc("crm_report_summary", args),
        db.rpc("crm_report_collectors", args),
        db.rpc("crm_report_telesales", args),
        db.rpc("crm_report_sources", args),
        db.rpc("crm_report_loss_reasons", args),
      ]);
      const firstError = summaryResult.error || collectorResult.error || telesalesResult.error || sourceResult.error || lossResult.error;
      if (firstError) throw firstError;
      setSummary(summaryResult.data as Summary);
      setCollectors((collectorResult.data || []) as CollectorRow[]);
      setTelesales((telesalesResult.data || []) as TelesalesRow[]);
      setSources((sourceResult.data || []) as SourceRow[]);
      setLosses((lossResult.data || []) as LossRow[]);
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setLoading(false); }
  }, [db, organizationId, branchId, from, to, language]);

  useEffect(() => { void load(); }, [load]);

  const cards = useMemo(() => {
    if (!summary) return [];
    return [
      { label: t.kpiTotal, value: summary.total },
      { label: t.kpiNew, value: summary.new_leads },
      { label: t.interested, value: summary.interested },
      { label: t.kpiDue, value: summary.followups_due },
      { label: t.kpiOverdue, value: summary.followups_overdue, danger: summary.followups_overdue > 0 },
      { label: t.negotiations, value: summary.negotiations },
      { label: t.kpiWon, value: summary.won },
      { label: t.kpiLost, value: summary.lost },
      { label: t.kpiRate, value: `${summary.conversion_rate}%` },
      { label: t.kpiPipeline, value: fmtMoney(summary.pipeline_value) },
      { label: t.kpiWonValue, value: fmtMoney(summary.won_value) },
      { label: t.kpiCycle, value: summary.avg_cycle_days ?? 0 },
    ];
  }, [summary, t]);

  function exportReports() {
    if (!summary) return;
    const headers = [ar ? "البند" : "Metric", ar ? "القيمة" : "Value"];
    const rows: (string | number)[][] = [
      [t.kpiTotal, summary.total], [t.kpiNew, summary.new_leads], [t.interested, summary.interested],
      [t.kpiDue, summary.followups_due], [t.kpiOverdue, summary.followups_overdue], [t.negotiations, summary.negotiations],
      [t.kpiWon, summary.won], [t.kpiLost, summary.lost], [t.kpiRate, summary.conversion_rate],
      [t.kpiPipeline, summary.pipeline_value], [t.kpiWonValue, summary.won_value], [t.kpiCycle, summary.avg_cycle_days],
      [], [t.collectors],
      [t.name, t.leadsAdded, t.withPhone, t.withEmail, t.duplicates, t.converted, t.won, t.qualityScore, t.topSource],
      ...collectors.map((row) => [row.display_name, row.leads_added, row.with_phone, row.with_email, row.duplicates, row.converted, row.won, row.quality_score, row.top_source || ""]),
      [], [t.telesales],
      [t.name, t.assigned, t.contacted, t.calls, t.noAnswer, t.interested, t.quotes, t.negotiations, t.won, t.lost, t.expected, t.wonValue, t.avgDays, t.rate, t.followupsDone, t.followupsLate],
      ...telesales.map((row) => [row.display_name, row.assigned, row.contacted, row.attempts, row.no_answer, row.interested, row.quotes, row.negotiations, row.won, row.lost, row.expected_value, row.won_value, row.avg_days_to_win, row.conversion_rate, row.followups_done, row.followups_overdue]),
      [], [t.sources],
      [t.source, t.sourceLeads, t.duplicates, t.converted, t.sourceWon, t.sourceRate, t.sourceValue, t.sourceScore],
      ...sources.map((row) => [row.source_name, row.leads, row.duplicates, row.converted, row.won, row.conversion_rate, row.won_value, row.avg_score]),
      [], [t.losses],
      [t.reasonCount, t.reasonValue],
      ...losses.map((row) => [row.reason_name, row.lost_count, row.lost_value]),
    ];
    downloadExcelFile(`MS-Factory-CRM-Report-${from}_${to}`, headers, rows);
  }

  return <div className="crm-reports">
    <div className="crm-filters">
      <label className="crm-filter-field">{t.from}<DateInput type="date" value={from} onChange={(event) => setFrom(event.target.value)}/></label>
      <label className="crm-filter-field">{t.to}<DateInput type="date" value={to} onChange={(event) => setTo(event.target.value)}/></label>
      <button className="catalog-button" onClick={() => { setFrom(monthStart); setTo(localDateString()); }}>{ar ? "هذا الشهر" : "This month"}</button>
      <button className="catalog-button export-excel-button" onClick={exportReports} disabled={!summary}><Download size={15}/>{t.export}</button>
    </div>

    {error && <div className="auth-message error" role="alert">{error}</div>}

    <div className="catalog-summary crm-summary">
      {cards.map((card) => <article key={card.label}><span>{card.label}</span><strong className={card.danger ? "negative-value" : "tabular"}>{card.value}</strong></article>)}
    </div>

    <section className="panel catalog-table-panel">
      <div className="crm-panel-head"><h3>{t.collectors}</h3></div>
      <div className="table-wrap"><table>
        <thead><tr><th>{t.name}</th><th>{t.leadsAdded}</th><th>{t.withPhone}</th><th>{t.withEmail}</th><th>{t.duplicates}</th><th>{t.converted}</th><th>{t.won}</th><th>{t.qualityScore}</th><th>{t.topSource}</th></tr></thead>
        <tbody>{collectors.map((row) => <tr key={row.user_id}>
          <td data-label={t.name}>{row.display_name}</td>
          <td data-label={t.leadsAdded} className="tabular">{row.leads_added}</td>
          <td data-label={t.withPhone} className="tabular">{row.with_phone}</td>
          <td data-label={t.withEmail} className="tabular">{row.with_email}</td>
          <td data-label={t.duplicates} className="tabular">{row.duplicates}</td>
          <td data-label={t.converted} className="tabular">{row.converted}</td>
          <td data-label={t.won} className="tabular">{row.won}</td>
          <td data-label={t.qualityScore} className="tabular">{row.quality_score}</td>
          <td data-label={t.topSource}>{row.top_source || "—"}</td>
        </tr>)}</tbody>
      </table></div>
      {!collectors.length && !loading && <div className="empty-state">{t.empty}</div>}
    </section>

    <section className="panel catalog-table-panel">
      <div className="crm-panel-head"><h3>{t.telesales}</h3></div>
      <div className="table-wrap"><table>
        <thead><tr><th>{t.name}</th><th>{t.assigned}</th><th>{t.contacted}</th><th>{t.calls}</th><th>{t.noAnswer}</th><th>{t.interested}</th><th>{t.quotes}</th><th>{t.negotiations}</th><th>{t.won}</th><th>{t.lost}</th><th>{t.expected}</th><th>{t.wonValue}</th><th>{t.avgDays}</th><th>{t.rate}</th><th>{t.followupsDone}</th><th>{t.followupsLate}</th></tr></thead>
        <tbody>{telesales.map((row) => <tr key={row.user_id}>
          <td data-label={t.name}>{row.display_name}</td>
          <td data-label={t.assigned} className="tabular">{row.assigned}</td>
          <td data-label={t.contacted} className="tabular">{row.contacted}</td>
          <td data-label={t.calls} className="tabular">{row.attempts}</td>
          <td data-label={t.noAnswer} className="tabular">{row.no_answer}</td>
          <td data-label={t.interested} className="tabular">{row.interested}</td>
          <td data-label={t.quotes} className="tabular">{row.quotes}</td>
          <td data-label={t.negotiations} className="tabular">{row.negotiations}</td>
          <td data-label={t.won} className="tabular">{row.won}</td>
          <td data-label={t.lost} className="tabular">{row.lost}</td>
          <td data-label={t.expected} className="tabular">{fmtMoney(row.expected_value)}</td>
          <td data-label={t.wonValue} className="tabular">{fmtMoney(row.won_value)}</td>
          <td data-label={t.avgDays} className="tabular">{row.avg_days_to_win}</td>
          <td data-label={t.rate} className="tabular">{row.conversion_rate}%</td>
          <td data-label={t.followupsDone} className="tabular">{row.followups_done}</td>
          <td data-label={t.followupsLate} className="tabular">{row.followups_overdue}</td>
        </tr>)}</tbody>
      </table></div>
      {!telesales.length && !loading && <div className="empty-state">{t.empty}</div>}
    </section>

    <div className="crm-file-columns">
      <section className="panel catalog-table-panel">
        <div className="crm-panel-head"><h3>{t.sources}</h3></div>
        <div className="table-wrap"><table>
          <thead><tr><th>{t.source}</th><th>{t.sourceLeads}</th><th>{t.duplicates}</th><th>{t.converted}</th><th>{t.sourceWon}</th><th>{t.sourceRate}</th><th>{t.sourceValue}</th><th>{t.sourceScore}</th></tr></thead>
          <tbody>{sources.map((row) => <tr key={row.source_id}>
            <td data-label={t.source}>{row.source_name}</td>
            <td data-label={t.sourceLeads} className="tabular">{row.leads}</td>
            <td data-label={t.duplicates} className="tabular">{row.duplicates}</td>
            <td data-label={t.converted} className="tabular">{row.converted}</td>
            <td data-label={t.sourceWon} className="tabular">{row.won}</td>
            <td data-label={t.sourceRate} className="tabular">{row.conversion_rate ?? 0}%</td>
            <td data-label={t.sourceValue} className="tabular">{fmtMoney(row.won_value)}</td>
            <td data-label={t.sourceScore} className="tabular">{row.avg_score ?? 0}</td>
          </tr>)}</tbody>
        </table></div>
      </section>

      <section className="panel catalog-table-panel">
        <div className="crm-panel-head"><h3>{t.losses}</h3></div>
        <div className="table-wrap"><table>
          <thead><tr><th>{t.lossReason}</th><th>{t.reasonCount}</th><th>{t.reasonValue}</th></tr></thead>
          <tbody>{losses.map((row) => <tr key={row.reason_id}>
            <td data-label={t.lossReason}>{row.reason_name}</td>
            <td data-label={t.reasonCount} className="tabular">{row.lost_count}</td>
            <td data-label={t.reasonValue} className="tabular">{fmtMoney(row.lost_value)}</td>
          </tr>)}</tbody>
        </table></div>
      </section>
    </div>
  </div>;
}
