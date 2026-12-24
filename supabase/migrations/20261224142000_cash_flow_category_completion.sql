-- Complete the cash-flow classification started in 20261224141000.
-- The live statement still returned unclassified rows for loan proceeds (2300)
-- and operating expenses (6130-6190), so map every remaining posting account.

update public.chart_of_accounts
   set cash_flow_category = 'operating'
 where cash_flow_category = 'unclassified'
   and account_code in (
     '1250', -- employee advances
     '1340', -- negative-inventory clearing
     '2000','2200', -- liabilities and VAT payable
     '4000','5000','6000','6100', -- legacy revenue / cost / expense parents
     '6130','6140','6150','6160','6170','6180','6190','6210', -- operating expenses
     '7000','7100' -- manufacturing cost lines
   );

update public.chart_of_accounts
   set cash_flow_category = 'financing'
 where cash_flow_category = 'unclassified'
   and account_code in ('2300','3000','3100'); -- loans payable and equity

update public.chart_of_accounts
   set cash_flow_category = 'excluded'
 where cash_flow_category = 'unclassified'
   and account_code in ('1000','1120'); -- cash and wallet rollup
