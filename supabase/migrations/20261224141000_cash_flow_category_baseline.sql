-- Cash-flow classification baseline (2026-12-24).
-- accounting_cash_flow_statement classifies the counterparty accounts of cash
-- journals; without categories every row comes back as 'unclassified' and the
-- report cannot separate operating / investing / financing flows. Only fill
-- accounts that are still unclassified so manual overrides are preserved.

update public.chart_of_accounts
   set cash_flow_category = 'operating'
 where cash_flow_category = 'unclassified'
   and account_code in (
     '1200', -- accounts receivable
     '1300','1310','1320','1330', -- inventory and WIP
     '2100','2210','2220','2230','2240', -- payables and accruals
     '3900', -- suspense
     '4100','4200','4900','4910', -- revenue, returns, count gains, purchase discounts
     '5100', -- cost of sales
     '6110','6120','6200','6220','6400', -- payroll, sales discounts, freight, count losses
     '7200','7300' -- manufacturing surplus / scrap
   );

update public.chart_of_accounts
   set cash_flow_category = 'investing'
 where cash_flow_category = 'unclassified'
   and account_code in ('1260','1270'); -- loans advanced

update public.chart_of_accounts
   set cash_flow_category = 'financing'
 where cash_flow_category = 'unclassified'
   and account_code in ('3200','3300'); -- retained earnings and capital

-- Cash and cash-equivalent accounts are the subject of the statement, never a
-- counterparty row; mark them excluded so they cannot leak into the output.
update public.chart_of_accounts
   set cash_flow_category = 'excluded'
 where cash_flow_category = 'unclassified'
   and account_code in ('1100','1110','112001','112002','112003');
