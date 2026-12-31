import type { Language } from "../../i18n";

export type CrmTab = "leads" | "distribution" | "telesales" | "pipeline" | "tasks" | "reports" | "settings";

export type LeadSource = { id: string; code: string; name_ar: string; name_en: string | null; sort_order: number; is_active: boolean };
export type PipelineStage = { id: string; code: string; name_ar: string; name_en: string | null; sort_order: number; is_won: boolean; is_lost: boolean; color: string | null; is_active: boolean };
export type LossReason = { id: string; code: string; name_ar: string; name_en: string | null; sort_order: number; is_active: boolean };
export type InteractionResult = { id: string; code: string; name_ar: string; name_en: string | null; outcome_group: string; sort_order: number; is_active: boolean };
export type ScoringRule = { id: string; code: string; name_ar: string; name_en: string | null; weight: number; sort_order: number; is_active: boolean };
export type TeamMember = { id: string; user_id: string; regions: string[]; specialties: string[]; max_open_leads: number; is_available: boolean };
export type CrmSettings = { hot_threshold: number; warm_threshold: number; stale_days: number; followup_overdue_hours: number; auto_assign_enabled: boolean };
export type StaffUser = { id: string; display_name: string };

export type Lead = {
  id: string;
  lead_number: string;
  full_name: string;
  company_name: string | null;
  phone: string | null;
  phone_alt: string | null;
  email: string | null;
  governorate: string | null;
  city: string | null;
  address: string | null;
  business_activity: string | null;
  activity_type: string | null;
  industry: string | null;
  interested_products: string | null;
  business_size: string | null;
  contact_person: string | null;
  contact_position: string | null;
  social_url: string | null;
  website: string | null;
  source_id: string | null;
  source_url: string | null;
  collected_by: string | null;
  collected_at: string;
  notes: string | null;
  status: string;
  stage_id: string | null;
  assigned_to: string | null;
  assigned_at: string | null;
  expected_value: number;
  probability: number;
  score: number;
  score_band: string | null;
  score_override_band: string | null;
  score_override_reason: string | null;
  priority: string;
  competitor: string | null;
  loss_reason_id: string | null;
  lost_at: string | null;
  won_at: string | null;
  next_follow_up_at: string | null;
  last_contact_at: string | null;
  contact_attempts: number;
  converted_party_id: string | null;
  converted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Interaction = {
  id: string;
  lead_id: string;
  interaction_type: string;
  result_code: string | null;
  outcome_group: string | null;
  occurred_at: string;
  duration_minutes: number | null;
  feedback: string | null;
  customer_response: string | null;
  interested_products: string | null;
  needs: string | null;
  budget: number | null;
  objections: string | null;
  next_step: string | null;
  next_follow_up_at: string | null;
  loss_reason_id: string | null;
  created_by: string | null;
};

export type FollowUp = {
  id: string;
  lead_id: string;
  assigned_to: string;
  title: string;
  notes: string | null;
  due_at: string;
  priority: string;
  status: string;
  completed_at: string | null;
  outcome: string | null;
};

export type ActivityLog = { id: string; lead_id: string | null; actor_id: string | null; action: string; details: Record<string, unknown>; created_at: string };

export type LeadAssignment = { id: string; lead_id: string; assigned_to: string; assigned_by: string | null; method: string; note: string | null; created_at: string };

export type DuplicateCandidate = {
  lead_id: string; lead_number: string; full_name: string; company_name: string | null;
  phone: string | null; email: string | null; status: string; assigned_to_name: string | null;
  created_at: string; match_score: number; matched_fields: string | null;
};

const ar = {
  title: "العملاء المحتملون والمبيعات الهاتفية",
  subtitle: "من جمع بيانات العميل حتى إتمام الصفقة وتحويله إلى عميل فعلي داخل الأطراف",
  tabs: {
    leads: "تجميع العملاء", distribution: "التوزيع", telesales: "المبيعات الهاتفية", pipeline: "خط الفرص",
    tasks: "المهام والمتابعات", reports: "التقارير", settings: "إعدادات CRM",
  },
  search: "ابحث بالاسم أو الهاتف أو الشركة...",
  allStatuses: "كل الحالات", allSources: "كل المصادر", allEmployees: "كل الموظفين", allStages: "كل المراحل",
  newLead: "عميل محتمل جديد", editLead: "تعديل بيانات العميل المحتمل", importLeads: "استيراد من Excel",
  refresh: "تحديث", save: "حفظ", cancel: "إلغاء", close: "إغلاق", delete: "حذف",
  empty: "لا يوجد عملاء محتملون بعد.", loading: "جارٍ التحميل...", saving: "جارٍ الحفظ...",
  required: "أكمل الاسم مع رقم هاتف أو بريد إلكتروني.",
  saved: "تم الحفظ.", error: "تعذر تنفيذ العملية.",
  number: "الرقم", name: "اسم العميل", company: "الشركة / المصنع", phone: "الهاتف", phoneAlt: "هاتف بديل",
  email: "البريد الإلكتروني", governorate: "المحافظة", city: "المدينة", address: "العنوان",
  businessActivity: "النشاط التجاري", activityType: "نوع النشاط", industry: "مجال العمل",
  interestedProducts: "المنتجات المهتم بها", businessSize: "حجم النشاط", contactPerson: "الشخص المسؤول",
  contactPosition: "منصبه", socialUrl: "رابط حساب العميل", website: "الموقع الإلكتروني",
  source: "المصدر", sourceUrl: "رابط الصفحة أو الحساب", collectedAt: "تاريخ الجمع", collectedBy: "جامع البيانات",
  notes: "ملاحظات", status: "الحالة", stage: "المرحلة", assignedTo: "مسند إلى", priority: "الأولوية",
  expectedValue: "قيمة الصفقة المتوقعة", probability: "احتمالية الإتمام %", score: "التقييم", band: "التصنيف",
  competitor: "المنافس", lossReason: "سبب الخسارة", lastContact: "آخر تواصل", nextFollowUp: "المتابعة القادمة",
  attempts: "محاولات التواصل", created: "تاريخ التسجيل", actions: "الإجراءات", open: "فتح الملف",
  distribute: "توزيع", autoDistribute: "توزيع تلقائي بالتناوب", selectAll: "تحديد الكل", selected: "المحدد",
  assignTo: "إسناد إلى", reassign: "إعادة إسناد", distributionHint: "اختر العملاء غير المسندين ثم وزّعهم على موظفي المبيعات الهاتفية.",
  teamRoster: "فريق المبيعات الهاتفية", regions: "المحافظات", specialties: "التخصصات", maxOpen: "الحد الأقصى للعملاء المفتوحة",
  available: "متاح", unavailable: "غير متاح", addMember: "إضافة عضو للفريق",
  myLeads: "عملائي المسندة إليّ", logContact: "تسجيل تواصل", interactionType: "نوع التواصل",
  result: "نتيجة المكالمة", occurredAt: "تاريخ ووقت التواصل", duration: "المدة (دقيقة)", feedback: "ملاحظات الموظف",
  response: "رد فعل العميل", needs: "احتياجات العميل", budget: "الميزانية المتوقعة", objections: "اعتراضات العميل",
  nextStep: "الخطوة القادمة", createFollowUp: "إنشاء مهمة متابعة",
  history: "سجل التواصل", noHistory: "لا يوجد تواصل مسجل بعد.", activity: "سجل النشاط",
  convert: "تحويل إلى عميل", convertTitle: "تحويل العميل المحتمل إلى طرف", convertHint: "سيُنشأ سجل عميل في موديول الأطراف بنفس البيانات، أو سيُربط بالعميل الموجود إذا كان مسجلاً بالفعل. لا يُنشأ أي قيد محاسبي أو رصيد افتتاحي.",
  convertDone: "تم التحويل إلى عميل", convertExisting: "تم ربط العميل الموجود", partyKind: "نوع الطرف",
  customer: "عميل", supplier: "مورد", both: "عميل ومورد", subcontractor: "مقاول",
  scoreOverride: "مراجعة التقييم", overrideBand: "التصنيف المعتمد", overrideReason: "سبب التعديل",
  markDuplicate: "تعليم كمكرر", duplicateOf: "مكرر من",
  duplicateTitle: "عملاء مسجلون مسبقاً", duplicateHint: "النظام وجد سجلات مشابهة. راجعها قبل الحفظ، أو أكّد الحفظ لتسجيل نسخة منفصلة.",
  duplicateForce: "حفظ على أي حال", matchedFields: "حقول متطابقة", matchScore: "درجة التشابه",
  tasksTitle: "المهام والمتابعات", dueToday: "مستحقة اليوم", overdue: "متأخرة", upcoming: "قادمة",
  complete: "إتمام", completed: "تم الإتمام", cancelTask: "إلغاء المهمة", taskOutcome: "نتيجة المتابعة",
  due: "الاستحقاق", taskTitle: "المهمة", noTasks: "لا توجد مهام مستحقة.",
  kpiTotal: "إجمالي Leads", kpiNew: "جديد", kpiInterested: "مهتم", kpiDue: "متابعات مستحقة",
  kpiOverdue: "متأخرة", kpiNegotiation: "تفاوض", kpiWon: "صفقات ناجحة", kpiLost: "صفقات مفقودة",
  kpiRate: "معدل التحويل", kpiPipeline: "قيمة الفرص المفتوحة", kpiWonValue: "قيمة الصفقات الناجحة",
  kpiCycle: "متوسط دورة البيع (يوم)", collectors: "أداء فريق جمع البيانات", telesales: "أداء فريق المبيعات الهاتفية",
  sources: "تحليل المصادر", losses: "أسباب خسارة الصفقات", from: "من", to: "إلى", apply: "تطبيق", export: "تصدير Excel",
  leadsAdded: "عملاء مضافون", withPhone: "بيانات هاتف", withEmail: "بريد إلكتروني", duplicates: "مكرر",
  converted: "محوَّل", qualityScore: "جودة البيانات %", topSource: "أفضل مصدر",
  assigned: "مسند", contacted: "تم التواصل", calls: "محاولات", noAnswer: "لم يرد", quotes: "عروض أسعار", interested: "مهتم", negotiations: "تفاوض",
  won: "ناجحة", lost: "مفقودة", expected: "قيمة متوقعة", wonValue: "قيمة ناجحة",
  avgDays: "متوسط أيام الإغلاق", rate: "نسبة التحويل", followupsDone: "متابعات منفذة", followupsLate: "متابعات متأخرة",
  sourceLeads: "عدد العملاء", sourceWon: "صفقات ناجحة", sourceRate: "نسبة التحويل", sourceValue: "قيمة الصفقات", sourceScore: "متوسط التقييم",
  reasonCount: "عدد الحالات", reasonValue: "قيمة الفرص",
  settingsSources: "مصادر العملاء", settingsStages: "مراحل البيع", settingsLosses: "أسباب الخسارة",
  settingsResults: "نتائج التواصل", settingsScoring: "معايير التقييم", settingsGeneral: "الإعدادات العامة",
  code: "الكود", nameAr: "الاسم بالعربية", nameEn: "الاسم بالإنجليزية", sortOrder: "الترتيب", active: "مفعّل",
  weight: "الوزن", hotThreshold: "حد التصنيف الساخن", warmThreshold: "حد التصنيف الدافئ",
  staleDays: "أيام اعتبار الفرصة راكدة", overdueHours: "ساعات اعتبار المتابعة متأخرة", autoAssign: "توزيع تلقائي عند الإضافة",
  isWon: "مرحلة إتمام", isLost: "مرحلة خسارة", outcomeGroup: "مجموعة النتيجة", add: "إضافة",
  importTitle: "استيراد العملاء المحتملين من Excel", importHint: "اختر ملف Excel أو CSV يحتوي الأعمدة: الاسم، الشركة، الهاتف، الهاتف البديل، البريد، المحافظة، المدينة، العنوان، النشاط، المنتجات، المصدر، ملاحظات.",
  importPreview: "معاينة قبل الحفظ", importRows: "عدد الصفوف", importValid: "صفوف صالحة", importSave: "حفظ الصفوف الصالحة",
  importDone: "تم الاستيراد", importSkipped: "صفوف متجاهلة", chooseFile: "اختيار ملف",
  noAccess: "لا تملك صلاحية تنفيذ هذا الإجراء.",
  cold: "بارد", warm: "دافئ", hot: "ساخن",
  statusNew: "جديد", statusAssigned: "مسند", statusContacted: "تم التواصل", statusQualified: "مؤهل",
  statusNegotiation: "تفاوض", statusWon: "صفقة ناجحة", statusLost: "مفقودة", statusDuplicate: "مكرر", statusArchived: "مؤرشف",
  priorityLow: "منخفضة", priorityNormal: "عادية", priorityHigh: "عالية", priorityUrgent: "عاجلة",
  typeCall: "مكالمة هاتفية", typeWhatsapp: "واتساب", typeEmail: "بريد إلكتروني", typeMeeting: "اجتماع",
  typeVisit: "زيارة ميدانية", typeOther: "أخرى",
  profile: "ملف العميل 360", basics: "البيانات الأساسية", timeline: "الخط الزمني", opportunity: "الفرصة البيعية",
  saveOpportunity: "حفظ الفرصة", value: "القيمة", closeDate: "تاريخ الإغلاق المتوقع",
  lostHint: "اختر سبب الخسارة قبل النقل إلى مرحلة الخسارة.",
  convertedTo: "تم التحويل إلى الطرف", viewParty: "رقم الطرف",
};

const en: typeof ar = {
  title: "Leads & Telesales",
  subtitle: "From lead collection to a closed deal converted into a real customer in Parties",
  tabs: {
    leads: "Lead collection", distribution: "Distribution", telesales: "Telesales", pipeline: "Pipeline",
    tasks: "Tasks & follow-ups", reports: "Reports", settings: "CRM settings",
  },
  search: "Search by name, phone or company...",
  allStatuses: "All statuses", allSources: "All sources", allEmployees: "All employees", allStages: "All stages",
  newLead: "New lead", editLead: "Edit lead", importLeads: "Import from Excel",
  refresh: "Refresh", save: "Save", cancel: "Cancel", close: "Close", delete: "Delete",
  empty: "No leads yet.", loading: "Loading...", saving: "Saving...",
  required: "Enter a name plus a phone number or an email address.",
  saved: "Saved.", error: "Unable to complete the operation.",
  number: "No.", name: "Lead name", company: "Company / factory", phone: "Phone", phoneAlt: "Alternate phone",
  email: "Email", governorate: "Governorate", city: "City", address: "Address",
  businessActivity: "Business activity", activityType: "Activity type", industry: "Industry",
  interestedProducts: "Interested products", businessSize: "Business size", contactPerson: "Contact person",
  contactPosition: "Position", socialUrl: "Social profile", website: "Website",
  source: "Source", sourceUrl: "Page or profile link", collectedAt: "Collected on", collectedBy: "Collected by",
  notes: "Notes", status: "Status", stage: "Stage", assignedTo: "Assigned to", priority: "Priority",
  expectedValue: "Expected deal value", probability: "Probability %", score: "Score", band: "Band",
  competitor: "Competitor", lossReason: "Loss reason", lastContact: "Last contact", nextFollowUp: "Next follow-up",
  attempts: "Contact attempts", created: "Registered", actions: "Actions", open: "Open file",
  distribute: "Distribute", autoDistribute: "Round-robin distribute", selectAll: "Select all", selected: "Selected",
  assignTo: "Assign to", reassign: "Reassign", distributionHint: "Select unassigned leads, then spread them over the telesales team.",
  teamRoster: "Telesales team", regions: "Regions", specialties: "Specialties", maxOpen: "Max open leads",
  available: "Available", unavailable: "Unavailable", addMember: "Add team member",
  myLeads: "Leads assigned to me", logContact: "Log contact", interactionType: "Contact type",
  result: "Call result", occurredAt: "Contact date and time", duration: "Duration (min)", feedback: "Employee feedback",
  response: "Customer response", needs: "Customer needs", budget: "Expected budget", objections: "Objections",
  nextStep: "Next step", createFollowUp: "Create a follow-up task",
  history: "Contact history", noHistory: "No contact recorded yet.", activity: "Activity log",
  convert: "Convert to customer", convertTitle: "Convert lead into a party", convertHint: "A party record is created with the same data, or linked to the existing customer when already registered. No journal or opening balance is created.",
  convertDone: "Converted into a customer", convertExisting: "Linked to the existing customer", partyKind: "Party kind",
  customer: "Customer", supplier: "Supplier", both: "Customer and supplier", subcontractor: "Subcontractor",
  scoreOverride: "Review score", overrideBand: "Approved band", overrideReason: "Reason",
  markDuplicate: "Mark as duplicate", duplicateOf: "Duplicate of",
  duplicateTitle: "Existing similar leads", duplicateHint: "Similar records were found. Review them before saving, or confirm to save a separate copy.",
  duplicateForce: "Save anyway", matchedFields: "Matched fields", matchScore: "Similarity",
  tasksTitle: "Tasks & follow-ups", dueToday: "Due today", overdue: "Overdue", upcoming: "Upcoming",
  complete: "Complete", completed: "Completed", cancelTask: "Cancel task", taskOutcome: "Follow-up outcome",
  due: "Due", taskTitle: "Task", noTasks: "No due tasks.",
  kpiTotal: "Total leads", kpiNew: "New", kpiInterested: "Interested", kpiDue: "Follow-ups due",
  kpiOverdue: "Overdue", kpiNegotiation: "Negotiation", kpiWon: "Won", kpiLost: "Lost",
  kpiRate: "Conversion rate", kpiPipeline: "Open pipeline value", kpiWonValue: "Won value",
  kpiCycle: "Average sales cycle (days)", collectors: "Lead collection performance", telesales: "Telesales performance",
  sources: "Source analysis", losses: "Loss reasons", from: "From", to: "To", apply: "Apply", export: "Export Excel",
  leadsAdded: "Leads added", withPhone: "With phone", withEmail: "With email", duplicates: "Duplicates",
  converted: "Converted", qualityScore: "Data quality %", topSource: "Top source",
  assigned: "Assigned", contacted: "Contacted", calls: "Attempts", noAnswer: "No answer", quotes: "Quotations", interested: "Interested", negotiations: "Negotiation",
  won: "Won", lost: "Lost", expected: "Expected value", wonValue: "Won value",
  avgDays: "Average closing days", rate: "Conversion rate", followupsDone: "Follow-ups done", followupsLate: "Late follow-ups",
  sourceLeads: "Leads", sourceWon: "Won deals", sourceRate: "Conversion", sourceValue: "Won value", sourceScore: "Average score",
  reasonCount: "Cases", reasonValue: "Opportunity value",
  settingsSources: "Lead sources", settingsStages: "Pipeline stages", settingsLosses: "Loss reasons",
  settingsResults: "Contact results", settingsScoring: "Scoring rules", settingsGeneral: "General settings",
  code: "Code", nameAr: "Arabic name", nameEn: "English name", sortOrder: "Order", active: "Active",
  weight: "Weight", hotThreshold: "Hot threshold", warmThreshold: "Warm threshold",
  staleDays: "Days before a deal is stale", overdueHours: "Hours before a follow-up is late", autoAssign: "Auto-assign on creation",
  isWon: "Won stage", isLost: "Lost stage", outcomeGroup: "Outcome group", add: "Add",
  importTitle: "Import leads from Excel", importHint: "Pick an Excel or CSV file with columns: name, company, phone, alternate phone, email, governorate, city, address, activity, products, source, notes.",
  importPreview: "Preview before saving", importRows: "Rows", importValid: "Valid rows", importSave: "Save valid rows",
  importDone: "Imported", importSkipped: "Skipped rows", chooseFile: "Choose file",
  noAccess: "You do not have permission for this action.",
  cold: "Cold", warm: "Warm", hot: "Hot",
  statusNew: "New", statusAssigned: "Assigned", statusContacted: "Contacted", statusQualified: "Qualified",
  statusNegotiation: "Negotiation", statusWon: "Won", statusLost: "Lost", statusDuplicate: "Duplicate", statusArchived: "Archived",
  priorityLow: "Low", priorityNormal: "Normal", priorityHigh: "High", priorityUrgent: "Urgent",
  typeCall: "Phone call", typeWhatsapp: "WhatsApp", typeEmail: "Email", typeMeeting: "Meeting",
  typeVisit: "Field visit", typeOther: "Other",
  profile: "Customer 360", basics: "Basic data", timeline: "Timeline", opportunity: "Opportunity",
  saveOpportunity: "Save opportunity", value: "Value", closeDate: "Expected close date",
  lostHint: "Pick a loss reason before moving the lead to a lost stage.",
  convertedTo: "Converted to party", viewParty: "Party number",
};

export const crmWords = { ar, en };
export type CrmWords = typeof ar;

export function words(language: Language): CrmWords {
  return language === "ar" ? ar : en;
}

export function statusLabel(status: string, t: CrmWords): string {
  const map: Record<string, string> = {
    new: t.statusNew, assigned: t.statusAssigned, contacted: t.statusContacted, qualified: t.statusQualified,
    negotiation: t.statusNegotiation, won: t.statusWon, lost: t.statusLost, duplicate: t.statusDuplicate,
    archived: t.statusArchived,
  };
  return map[status] || status;
}

export function bandLabel(band: string | null, t: CrmWords): string {
  if (band === "hot") return t.hot;
  if (band === "warm") return t.warm;
  if (band === "cold") return t.cold;
  return "—";
}

export function priorityLabel(priority: string, t: CrmWords): string {
  const map: Record<string, string> = { low: t.priorityLow, normal: t.priorityNormal, high: t.priorityHigh, urgent: t.priorityUrgent };
  return map[priority] || priority;
}

export function interactionTypeLabel(type: string, t: CrmWords): string {
  const map: Record<string, string> = {
    call: t.typeCall, whatsapp: t.typeWhatsapp, email: t.typeEmail, meeting: t.typeMeeting, visit: t.typeVisit, other: t.typeOther,
  };
  return map[type] || type;
}

export function partyKindLabel(kind: string, t: CrmWords): string {
  const map: Record<string, string> = { customer: t.customer, supplier: t.supplier, both: t.both, subcontractor: t.subcontractor };
  return map[kind] || kind;
}

export function stageLabel(stage: PipelineStage | undefined, isArabic: boolean): string {
  if (!stage) return "—";
  return isArabic ? stage.name_ar : stage.name_en || stage.name_ar;
}

export function sourceLabel(source: LeadSource | undefined, isArabic: boolean): string {
  if (!source) return "—";
  return isArabic ? source.name_ar : source.name_en || source.name_ar;
}

export function effectiveBand(lead: Lead): string | null {
  return lead.score_override_band || lead.score_band;
}

export function isOpenLead(lead: Lead): boolean {
  return !["won", "lost", "archived", "duplicate"].includes(lead.status);
}

export function isOverdue(lead: Lead): boolean {
  return !!lead.next_follow_up_at && isOpenLead(lead) && new Date(lead.next_follow_up_at).getTime() < Date.now();
}
