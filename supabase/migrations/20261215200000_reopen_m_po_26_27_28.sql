-- Correct MGR-PO-26/27/28 (displayed M-PO-26/27/28): user confirmed 2026-12-15
-- that the November 18 Lacoste/Armani/Tommy subcontract jobs were never
-- received into finished goods, although the 2026-12-11 reconstruction booked
-- MGR-PO-26 as completed with a 480-unit receipt (journal MF-D073B12D405147:
-- Dr 1320 / Cr 1310, 29,877.4080).
--
-- The 335 Lacoste units sold on 2026-12-03 (sales invoice 138, Julio office)
-- were ready-made purchases from Hook (336 @ 430.0000 on the same day), not
-- output of MGR-PO-26. The reconstruction nevertheless costed that sale at
-- the blended 213.6733 from the bogus receipt layer. This migration therefore:
--   1. posts a reversing journal for the MGR-PO-26 receipt (originals kept),
--   2. zeroes the receipt stock movement and removes the receipt row
--      (received_quantity must stay > 0 by constraint, so it cannot be zeroed),
--   3. reallocates the 335-unit sale consumption from the receipt layer to
--      the Hook purchase layer (336 -> 1 remaining) and posts a compensating
--      COGS journal Dr 5100 / Cr 1320 for 335*430 - original COGS,
--   4. reopens MGR-PO-26 as in_progress with received_quantity = 0 (user
--      correction 2026-12-15: show it in_progress like 27/28; its materials
--      are fully dispatched/consumed and the receipt workflow moves it to
--      ready_to_receive when recording resumes),
--   5. moves the still-open MGR-PO-27/28 (draft, received 0, nothing
--      dispatched) to in_progress.
-- Guarded: on a clean database (no legacy jobs) it is a no-op; on a database
-- where the expected pre-state differs it raises and changes nothing.
-- Re-running after a successful apply is a no-op (already-corrected check).

do $$
declare
  v_job public.subcontract_jobs%rowtype;
  v_receipt public.subcontract_job_receipts%rowtype;
  v_receipt_movement public.stock_movements%rowtype;
  v_purchase_movement public.stock_movements%rowtype;
  v_sales_movement public.stock_movements%rowtype;
  v_amount numeric;
  v_cogs numeric;
  v_delta numeric;
  v_reversal_id uuid;
  v_cogs_id uuid;
  v_acct1310 uuid;
  v_acct1320 uuid;
  v_acct5100 uuid;
  v_currency text := 'EGP';
  v_count integer;
  v_job2 public.subcontract_jobs%rowtype;
  v_updated integer;
begin
  select * into v_job from public.subcontract_jobs where job_number = 'MGR-PO-26';
  if not found then
    -- Clean rebuild: nothing to correct. 27/28 likewise absent.
    return;
  end if;

  if v_job.status in ('ready_to_receive', 'in_progress') and coalesce(v_job.received_quantity, 0) = 0
     and not exists (select 1 from public.subcontract_job_receipts where subcontract_job_id = v_job.id) then
    -- Already corrected (idempotent re-run guard); normalize to in_progress.
    update public.subcontract_jobs
       set status = 'in_progress'
     where id = v_job.id and status = 'ready_to_receive';
  else
    -- ---- Validate the exact expected pre-state before touching anything ----
    if v_job.status <> 'completed' or v_job.planned_quantity <> 480 or coalesce(v_job.received_quantity, 0) <> 480 then
      raise exception 'MGR-PO-26 reopen guard: unexpected job state status %, planned %, received %',
        v_job.status, v_job.planned_quantity, v_job.received_quantity;
    end if;

    select count(*) into v_count from public.subcontract_job_receipts where subcontract_job_id = v_job.id;
    if v_count <> 1 then
      raise exception 'MGR-PO-26 reopen guard: expected exactly 1 receipt, found %', v_count;
    end if;
    select * into v_receipt from public.subcontract_job_receipts where subcontract_job_id = v_job.id;
    if v_receipt.received_quantity <> 480 or v_receipt.accepted_quantity <> 480 or v_receipt.rejected_quantity <> 0 then
      raise exception 'MGR-PO-26 reopen guard: unexpected receipt quantities %/%/%',
        v_receipt.received_quantity, v_receipt.accepted_quantity, v_receipt.rejected_quantity;
    end if;

    select coalesce(sum(debit), 0) into v_amount
    from public.journal_lines
    where journal_id = v_receipt.journal_id and account_code = '1320';
    if v_amount <> 29877.4080 then
      raise exception 'MGR-PO-26 reopen guard: unexpected receipt journal amount %', v_amount;
    end if;
    select account_id into v_acct1310 from public.journal_lines
      where journal_id = v_receipt.journal_id and account_code = '1310';
    select account_id into v_acct1320 from public.journal_lines
      where journal_id = v_receipt.journal_id and account_code = '1320';

    select * into v_receipt_movement from public.stock_movements where id = v_receipt.stock_movement_id;
    if not found or v_receipt_movement.quantity_in <> 480 or v_receipt_movement.product_id <> v_job.product_id then
      raise exception 'MGR-PO-26 reopen guard: unexpected receipt stock movement';
    end if;

    select count(*) into v_count from public.stock_cost_layers
      where source_movement_id = v_receipt_movement.id;
    if v_count <> 1 or (select quantity_remaining from public.stock_cost_layers
                          where source_movement_id = v_receipt_movement.id) <> 145 then
      raise exception 'MGR-PO-26 reopen guard: receipt cost layer is not the expected 145 remaining';
    end if;

    select * into v_purchase_movement from public.stock_movements
      where product_id = v_job.product_id and movement_type = 'purchase_invoice'
        and quantity_in = 336 and unit_cost = 430;
    if not found then
      raise exception 'MGR-PO-26 reopen guard: Hook purchase movement (336 @ 430) not found';
    end if;
    if (select quantity_remaining from public.stock_cost_layers
          where source_movement_id = v_purchase_movement.id) <> 336 then
      raise exception 'MGR-PO-26 reopen guard: Hook purchase layer is not the expected 336 remaining';
    end if;

    select * into v_sales_movement from public.stock_movements
      where product_id = v_job.product_id and movement_type = 'sales_invoice'
        and quantity_out = 335 and unit_cost = 213.6733;
    if not found then
      raise exception 'MGR-PO-26 reopen guard: Lacoste sale movement (335 @ 213.6733, invoice 138) not found';
    end if;

    select coalesce(sum(debit), 0) into v_cogs
    from public.journal_lines
    where journal_id = v_sales_movement.journal_id and account_code = '5100';
    if v_cogs <= 0 then
      raise exception 'MGR-PO-26 reopen guard: sales COGS journal amount not found';
    end if;
    select account_id into v_acct5100 from public.journal_lines
      where journal_id = v_sales_movement.journal_id and account_code = '5100';
    v_delta := round(335 * 430 - v_cogs, 4);
    if v_delta <= 0 then
      raise exception 'MGR-PO-26 reopen guard: non-positive COGS correction delta %', v_delta;
    end if;

    -- ---- 1) Reversing journal for the bogus receipt (original kept) ----
    insert into public.journals(
      organization_id, branch_id, journal_number, journal_date, description,
      status, created_by, posted_at, reversal_of, is_manual_entry)
    values(
      v_job.organization_id, v_job.branch_id,
      'MF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 14)),
      date '2026-12-15',
      'Reversal: subcontract finished goods receipt / MGR-PO-26 - goods never received; user correction 2026-12-15 (receipt 480 reversed to 0; invoice 138 units were Hook purchases)',
      'posted',
      (select created_by from public.journals where id = v_receipt.journal_id),
      now(), v_receipt.journal_id, false)
    returning id into v_reversal_id;

    insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
    values
      (v_reversal_id, '1310', v_acct1310, 'MGR-PO-26 receipt reversal', v_amount, 0, v_currency, 1),
      (v_reversal_id, '1320', v_acct1320, 'MGR-PO-26 receipt reversal', 0, v_amount, v_currency, 1);

    -- ---- 2) COGS correction: invoice 138 units costed at Hook purchase price ----
    insert into public.journals(
      organization_id, branch_id, journal_number, journal_date, description,
      status, created_by, posted_at, is_manual_entry)
    values(
      v_job.organization_id, v_job.branch_id,
      'MF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 14)),
      date '2026-12-15',
      'COGS correction: Lacoste sales invoice 138 (Julio office) 335 units were Hook purchases @430, not MGR-PO-26 receipt output @62.2446',
      'posted',
      (select created_by from public.journals where id = v_sales_movement.journal_id),
      now(), false)
    returning id into v_cogs_id;

    insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
    values
      (v_cogs_id, '5100', v_acct5100, 'Invoice 138 COGS correction to Hook cost', v_delta, 0, v_currency, 1),
      (v_cogs_id, '1320', v_acct1320, 'Invoice 138 COGS correction to Hook cost', 0, v_delta, v_currency, 1);

    -- ---- 3) Stock: zero the receipt movement, reallocate layer consumption ----
    update public.stock_movements
       set quantity_in = 0, entered_quantity = 0, subcontract_job_receipt_id = null
     where id = v_receipt_movement.id;

    update public.stock_cost_layers
       set quantity_remaining = 0
     where source_movement_id = v_receipt_movement.id;

    update public.stock_cost_layers
       set quantity_remaining = quantity_remaining - 335
     where source_movement_id = v_purchase_movement.id;

    update public.stock_movements
       set unit_cost = 430
     where id = v_sales_movement.id;

    delete from public.subcontract_job_receipts where id = v_receipt.id;

    -- ---- 4) Reopen the job: materials settled, output still outstanding ----
    update public.subcontract_jobs
       set status = 'in_progress', received_quantity = 0
     where id = v_job.id;

    insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
    values(v_job.organization_id, v_job.branch_id, null, 'subcontract_job.reopened_receipt_reversed', 'subcontract_jobs', v_job.id,
      jsonb_build_object('status', 'completed', 'received_quantity', 480, 'receipt_journal_id', v_receipt.journal_id),
      jsonb_build_object('status', 'in_progress', 'received_quantity', 0,
        'reversal_journal_id', v_reversal_id, 'cogs_correction_journal_id', v_cogs_id,
        'reason', 'Goods never received (user correction 2026-12-15); invoice 138 units were Hook purchases sold to Julio office'));
  end if;

  -- ---- 5) MGR-PO-27/28: still open, nothing dispatched or received ----
  for v_job2 in
    select * from public.subcontract_jobs
     where job_number in ('MGR-PO-27', 'MGR-PO-28')
       and status = 'draft' and coalesce(received_quantity, 0) = 0
       and not exists (select 1 from public.subcontract_job_receipts r where r.subcontract_job_id = subcontract_jobs.id)
  loop
    update public.subcontract_jobs set status = 'in_progress' where id = v_job2.id;
    get diagnostics v_updated = row_count;
    if v_updated = 1 then
      insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
      values(v_job2.organization_id, v_job2.branch_id, null, 'subcontract_job.reopened', 'subcontract_jobs', v_job2.id,
        jsonb_build_object('status', 'draft', 'received_quantity', 0),
        jsonb_build_object('status', 'in_progress', 'received_quantity', 0,
          'reason', 'November 18 job still open under manufacturing; finished goods not received (user correction 2026-12-15)'));
    end if;
  end loop;
end $$;
