-- MS Factory ERP reference data. Idempotent; run only after applying migrations 0001-0004
-- to the dedicated MS Factory Supabase project.

insert into public.currencies (code, name_ar, name_en, decimal_places, is_active)
values
  ('EGP', 'جنيه مصري', 'Egyptian Pound', 2, true),
  ('USD', 'دولار أمريكي', 'US Dollar', 2, true),
  ('EUR', 'يورو', 'Euro', 2, true)
on conflict (code) do update set
  name_ar = excluded.name_ar,
  name_en = excluded.name_en,
  decimal_places = excluded.decimal_places,
  is_active = excluded.is_active;

insert into public.units_of_measure (code, name_ar, name_en, decimal_places, is_active)
values
  ('PCS', 'قطعة', 'Piece', 0, true),
  ('M', 'متر', 'Meter', 3, true),
  ('CM', 'سنتيمتر', 'Centimeter', 1, true),
  ('KG', 'كيلوجرام', 'Kilogram', 3, true),
  ('G', 'جرام', 'Gram', 0, true),
  ('DOZ', 'دستة', 'Dozen', 0, true),
  ('SET', 'طقم', 'Set', 0, true),
  ('ROLL', 'رول', 'Roll', 2, true),
  ('BOX', 'كرتونة', 'Carton', 0, true)
on conflict (code) do update set
  name_ar = excluded.name_ar,
  name_en = excluded.name_en,
  decimal_places = excluded.decimal_places,
  is_active = excluded.is_active;

insert into public.roles (code, name_ar, name_en)
values
  ('admin', 'مدير النظام', 'Administrator'),
  ('accountant', 'محاسب', 'Accountant'),
  ('sales', 'مسؤول مبيعات', 'Sales Officer'),
  ('storekeeper', 'أمين مخزن', 'Storekeeper'),
  ('production', 'مدير إنتاج', 'Production Manager'),
  ('subcontract_manager', 'مسؤول التصنيع لدى الغير', 'Subcontract Manager')
on conflict (code) do update set
  name_ar = excluded.name_ar,
  name_en = excluded.name_en;

insert into public.permissions (code, description_ar, description_en)
values
  ('dashboard.view', 'عرض لوحة التحكم', 'View dashboard'),
  ('sales.view', 'عرض المبيعات', 'View sales'),
  ('sales.create', 'إنشاء مستندات المبيعات', 'Create sales documents'),
  ('sales.approve', 'اعتماد المبيعات', 'Approve sales'),
  ('sales.post', 'ترحيل المبيعات', 'Post sales'),
  ('purchases.view', 'عرض المشتريات', 'View purchases'),
  ('purchases.create', 'إنشاء مستندات المشتريات', 'Create purchase documents'),
  ('purchases.approve', 'اعتماد المشتريات', 'Approve purchases'),
  ('purchases.post', 'ترحيل المشتريات', 'Post purchases'),
  ('parties.manage', 'إدارة العملاء والموردين', 'Manage customers and suppliers'),
  ('products.manage', 'إدارة الأصناف والمتغيرات', 'Manage products and variants'),
  ('warehouses.manage', 'إدارة المخازن', 'Manage warehouses'),
  ('inventory.view', 'عرض المخزون', 'View inventory'),
  ('inventory.move', 'إنشاء حركات مخزنية', 'Create stock movements'),
  ('inventory.adjust', 'اعتماد التسويات والجرد', 'Approve adjustments and counts'),
  ('production.manage', 'إدارة التصنيع الداخلي', 'Manage in-house production'),
  ('subcontracting.manage', 'إدارة التصنيع لدى الغير', 'Manage subcontracting'),
  ('accounting.view', 'عرض الحسابات', 'View accounting'),
  ('accounting.journal.create', 'إنشاء قيود يومية', 'Create journal entries'),
  ('accounting.journal.post', 'ترحيل القيود اليومية', 'Post journal entries'),
  ('treasury.manage', 'إدارة الخزينة والبنوك', 'Manage treasury and banks'),
  ('reports.view', 'عرض التقارير', 'View reports'),
  ('users.manage', 'إدارة المستخدمين والصلاحيات', 'Manage users and permissions'),
  ('settings.manage', 'إدارة إعدادات الشركة', 'Manage company settings')
on conflict (code) do update set
  description_ar = excluded.description_ar,
  description_en = excluded.description_en;

with role_permission_codes(role_code, permission_code) as (
  values
    ('admin', 'dashboard.view'),
    ('admin', 'sales.view'), ('admin', 'sales.create'), ('admin', 'sales.approve'), ('admin', 'sales.post'),
    ('admin', 'purchases.view'), ('admin', 'purchases.create'), ('admin', 'purchases.approve'), ('admin', 'purchases.post'),
    ('admin', 'parties.manage'), ('admin', 'products.manage'), ('admin', 'warehouses.manage'),
    ('admin', 'inventory.view'), ('admin', 'inventory.move'), ('admin', 'inventory.adjust'),
    ('admin', 'production.manage'), ('admin', 'subcontracting.manage'),
    ('admin', 'accounting.view'), ('admin', 'accounting.journal.create'), ('admin', 'accounting.journal.post'),
    ('admin', 'treasury.manage'), ('admin', 'reports.view'), ('admin', 'users.manage'), ('admin', 'settings.manage'),

    ('accountant', 'dashboard.view'), ('accountant', 'sales.view'), ('accountant', 'purchases.view'),
    ('accountant', 'parties.manage'), ('accountant', 'accounting.view'), ('accountant', 'accounting.journal.create'),
    ('accountant', 'accounting.journal.post'), ('accountant', 'treasury.manage'), ('accountant', 'reports.view'),

    ('sales', 'dashboard.view'), ('sales', 'sales.view'), ('sales', 'sales.create'),
    ('sales', 'parties.manage'), ('sales', 'products.manage'), ('sales', 'reports.view'),

    ('storekeeper', 'dashboard.view'), ('storekeeper', 'products.manage'), ('storekeeper', 'warehouses.manage'),
    ('storekeeper', 'inventory.view'), ('storekeeper', 'inventory.move'), ('storekeeper', 'reports.view'),

    ('production', 'dashboard.view'), ('production', 'products.manage'), ('production', 'warehouses.manage'),
    ('production', 'inventory.view'), ('production', 'production.manage'), ('production', 'reports.view'),

    ('subcontract_manager', 'dashboard.view'), ('subcontract_manager', 'parties.manage'),
    ('subcontract_manager', 'products.manage'), ('subcontract_manager', 'inventory.view'),
    ('subcontract_manager', 'subcontracting.manage'), ('subcontract_manager', 'reports.view')
)
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from role_permission_codes rpc
join public.roles r on r.code = rpc.role_code
join public.permissions p on p.code = rpc.permission_code
on conflict do nothing;
