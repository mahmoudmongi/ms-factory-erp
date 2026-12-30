// Turns the returns imported from Manager (documents only) into real return
// vouchers tied to the journals that already carry their accounting effect.
// Never creates a journal, a stock movement or a balance change: it only
// builds the missing sales_returns / purchase_returns records, corrects the
// imported sales-return documents from cost to the real sale value taken from
// their journal, and links the existing stock movements.
//
//   node supabase/repairs/imported_returns_20261230.mjs            # dry run
//   node supabase/repairs/imported_returns_20261230.mjs --apply    # write
//
// Requires TEST_DATABASE_URL (project kgnucuzqiauufyiageez). Refuses any other
// project unless --allow-target is passed explicitly.
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const ALLOW_OTHER = process.argv.includes("--allow-target");
const TEST_PROJECT = "kgnucuzqiauufyiageez";
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
const q = async (sql, params) => (await client.query(sql, params)).rows;

const refMatch = /db\.([a-z0-9]+)\.supabase\.(?:co|net)/.exec(url) || /postgres\.([a-z0-9]+)/.exec(url);
const ref = refMatch ? refMatch[1] : "";
if (!ALLOW_OTHER && ref !== TEST_PROJECT) {
  throw new Error(`Refusing to run on project ref "${ref || "unknown"}" — expected Test ${TEST_PROJECT}`);
}

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

async function journalShape(journalId, kind) {
  const lines = await q(
    `select account_code, debit, credit, party_id, description
       from journal_lines where journal_id = $1 order by account_code, debit desc`,
    [journalId]
  );
  const sum = (code, side) =>
    round2(lines.filter((line) => line.account_code === code).reduce((total, line) => total + Number(line[side]), 0));
  return {
    lines,
    partyLine: kind === "sales" ? sum("1200", "credit") : sum("2100", "debit"),
    revenueLine: kind === "sales" ? sum("4100", "debit") : 0,
    costLines: lines
      .filter((line) => line.account_code === "1300" && Number(kind === "sales" ? line.debit : line.credit) > 0)
      .map((line) => Number(kind === "sales" ? line.debit : line.credit)),
    saleLines: lines.filter((line) => line.account_code === "4100" && Number(line.debit) > 0).map((line) => Number(line.debit)),
  };
}

// Splits a journal revenue/cost total over the return lines. When each line
// carries one cost amount that the journal shows separately, the amounts pair
// up exactly; otherwise the value is shared in proportion to the line value.
function allocateAmounts(lines, amounts, key) {
  const total = round2(lines.reduce((total, line) => total + Number(line[key]), 0));
  if (!lines.length) return [];
  if (amounts.length === lines.length) {
    const sortedAmounts = [...amounts].map(round2).sort((a, b) => a - b);
    const sortedLines = [...lines].map((line) => round2(line[key])).sort((a, b) => a - b);
    if (sortedAmounts.every((amount, index) => Math.abs(amount - sortedLines[index]) < 0.02)) {
      const rows = lines.map((line) => ({ line, amount: round2(line[key]) })).sort((a, b) => a.amount - b.amount);
      return rows.map((row, index) => ({ line: row.line, amount: sortedAmounts[index] }));
    }
  }
  const journalTotal = round2(amounts.reduce((sum, amount) => sum + amount, 0));
  let assigned = 0;
  return lines.map((line, index) => {
    const amount =
      index === lines.length - 1
        ? round2(journalTotal - assigned)
        : round2((Number(line[key]) / (total || 1)) * journalTotal);
    assigned = round2(assigned + amount);
    return { line, amount };
  });
}

const documents = await q(`
  select d.id, d.document_type, d.document_number, d.document_date, d.party_id,
         d.currency_code, d.exchange_rate, d.notes, d.branch_id, d.organization_id,
         p.party_code,
         (select count(*) from sales_returns r where r.source_document_id = d.id) as sales_return_rows,
         (select count(*) from purchase_returns r where r.source_document_id = d.id) as purchase_return_rows
    from documents d
    join parties p on p.id = d.party_id
   where d.document_type in ('sales_return', 'purchase_return')
     and d.status = 'posted'
   order by d.document_date, d.document_number`);

const plan = [];
for (const document of documents) {
  const kind = document.document_type === "sales_return" ? "sales" : "purchase";
  const table = kind === "sales" ? "sales_returns" : "purchase_returns";
  const existing = Number(kind === "sales" ? document.sales_return_rows : document.purchase_return_rows);
  if (existing > 0) continue;

  const movements = await q(
    `select id, product_id, variant_id, warehouse_id, quantity_in, quantity_out, unit_cost,
            entered_quantity, unit_code, conversion_to_base, journal_id
       from stock_movements where source_document_id = $1`,
    [document.id]
  );
  if (!movements.length) {
    plan.push({ document, kind, skip: "لا توجد حركة مخزون مرتبطة بالمستند" });
    continue;
  }
  const journalIds = [...new Set(movements.map((movement) => movement.journal_id).filter(Boolean))];
  if (journalIds.length !== 1) {
    plan.push({ document, kind, skip: `عدد القيود المرتبطة بالحركة ${journalIds.length} — يحتاج مراجعة` });
    continue;
  }
  const journal = (
    await q(`select id, journal_number, journal_date, status from journals where id = $1`, [journalIds[0]])
  )[0];
  if (!journal || journal.status !== "posted") {
    plan.push({ document, kind, skip: "القيد المرتبط غير مرحّل" });
    continue;
  }
  const shape = await journalShape(journal.id, kind);
  const lines = await q(
    `select dl.id, dl.product_id, dl.variant_id, dl.quantity, dl.unit_price, dl.line_total,
            dl.unit_code, dl.conversion_to_base, p.base_unit
       from document_lines dl join products p on p.id = dl.product_id
      where dl.document_id = $1 order by dl.id`,
    [document.id]
  );
  if (!lines.length) {
    plan.push({ document, kind, skip: "المستند بلا بنود" });
    continue;
  }
  const costTotal = round2(lines.reduce((sum, line) => sum + Number(line.line_total), 0));
  const journalCost = round2(shape.costLines.reduce((sum, amount) => sum + amount, 0));
  const value = kind === "sales" ? shape.revenueLine : shape.partyLine;
  if (!value) {
    plan.push({ document, kind, skip: "القيد لا يحمل قيمة مردود على حساب الطرف" });
    continue;
  }
  const values = kind === "sales" ? allocateAmounts(lines, shape.saleLines, "line_total") : lines.map((line) => ({ line, amount: round2(line.line_total) }));
  const valuesTotal = round2(values.reduce((sum, row) => sum + row.amount, 0));
  const entry = {
    document,
    kind,
    table,
    journal,
    movements,
    lines,
    values,
    costTotal,
    journalCost,
    value,
    valuesTotal,
    skip: null,
    invoice: null,
    allocations: [],
  };

  // Invoice link, only when a posted invoice of the same party holds every
  // returned product at the same sale price with enough quantity.
  if (kind === "sales") {
    let candidate = null;
    for (const row of values) {
      const unitPrice = round2(row.amount / Number(row.line.quantity));
      const found = await q(
        `select distinct d2.id, d2.document_number
           from documents d2
           join document_lines dl on dl.document_id = d2.id
          where d2.document_type = 'sales_invoice' and d2.status = 'posted'
            and d2.party_id = $1 and dl.product_id = $2
            and abs(dl.unit_price - $3::numeric) <= 0.01
            and d2.document_date <= $4::date
            and dl.quantity >= $5::numeric`,
        [document.party_id, row.line.product_id, unitPrice, document.document_date, row.line.quantity]
      );
      if (found.length !== 1 || (candidate && candidate.id !== found[0].id)) {
        candidate = null;
        break;
      }
      candidate = found[0];
    }
    entry.invoice = candidate;
    if (candidate) {
      for (const row of values) {
        const unitPrice = round2(row.amount / Number(row.line.quantity));
        const invoiceLine = (
          await q(
            `select dl.id, dl.quantity from document_lines dl
              where dl.document_id = $1 and dl.product_id = $2
                and abs(dl.unit_price - $3::numeric) <= 0.01
              order by dl.quantity desc limit 1`,
            [candidate.id, row.line.product_id, unitPrice]
          )
        )[0];
        if (invoiceLine) entry.allocations.push({ invoiceLine, row });
      }
    }
  }
  plan.push(entry);
}

console.log(`\n${APPLY ? "APPLY" : "DRY RUN"} — ${plan.length} مستندًا:\n`);
for (const entry of plan) {
  if (entry.skip) {
    console.log(`SKIP ${entry.document.document_number} (${entry.document.party_code}) — ${entry.skip}`);
    continue;
  }
  const { document, journal } = entry;
  console.log(
    `${document.document_type === "sales_return" ? "بيع" : "شراء"} ${document.document_number} · ${new Date(document.document_date)
      .toISOString()
      .slice(0, 10)} · ${document.party_code} · قيد ${journal.journal_number} · المستند الآن ${entry.costTotal} → قيمة ${entry.value}` +
      ` · بنود ${entry.lines.length} · فرق تكلفة القيد ${round2(entry.journalCost - entry.costTotal)}` +
      ` · فاتورة ${entry.invoice ? entry.invoice.document_number : "—"}`
  );
}

const totals = plan.reduce(
  (sum, entry) => {
    if (entry.skip) {
      sum.skipped += 1;
      return sum;
    }
    sum.ready += 1;
    sum.value = round2(sum.value + entry.value);
    if (entry.kind === "sales" && Math.abs(entry.valuesTotal - entry.value) > 0.01) sum.mismatch += 1;
    return sum;
  },
  { ready: 0, skipped: 0, value: 0, mismatch: 0 }
);
console.log(`\nجاهز ${totals.ready} · متخطى ${totals.skipped} · إجمالي القيمة ${totals.value} · فروق ${totals.mismatch}`);

if (!APPLY) {
  await client.end();
  process.exit(0);
}

await client.query("begin");
try {
  for (const entry of plan) {
    if (entry.skip) continue;
    const { document, kind, journal, movements, values } = entry;
    // A return voucher carries one warehouse; the movements keep their own.
    const byWarehouse = new Map();
    for (const movement of movements) {
      const quantity = Number(movement.quantity_in || movement.quantity_out || 0);
      byWarehouse.set(movement.warehouse_id, (byWarehouse.get(movement.warehouse_id) || 0) + quantity);
    }
    const warehouseId = [...byWarehouse.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const mixedWarehouses = byWarehouse.size > 1;

    // Correct the imported document lines from cost to the real sale value.
    for (const row of values) {
      const unitPrice = round2(row.amount / Number(row.line.quantity));
      const conversion = Number(row.line.conversion_to_base || 1);
      const unitCode = row.line.unit_code || "قطعة";
      await client.query(
        `update document_lines set unit_price = $2, line_total = $3 where id = $1`,
        [row.line.id, unitPrice, row.amount]
      );
      const side = kind === "sales" ? "quantity_in" : "quantity_out";
      const movement = movements.find(
        (item) =>
          item.product_id === row.line.product_id &&
          Math.abs(Number(item[side]) - Number(row.line.quantity) * conversion) < 0.0005
      );
      if (!movement) throw new Error(`لا توجد حركة مطابقة للبند في ${document.document_number}`);
      row.movement = movement;
    }

    // Allocations mirror the batch import: one allocation per returned invoice
    // line, sized to the invoiced quantity and costed at the movement cost.
    const allocationByLine = new Map();
    for (const allocation of entry.allocations) {
      const movementCost = Number(allocation.row.movement?.unit_cost ?? movements[0].unit_cost ?? 0);
      const existing = (
        await q(
          `select id from sales_invoice_allocations where invoice_line_id = $1 and delivery_line_id is null limit 1`,
          [allocation.invoiceLine.id]
        )
      )[0];
      const id = existing
        ? existing.id
        : (
            await client.query(
              `insert into sales_invoice_allocations(invoice_line_id, delivery_line_id, quantity, unit_cost)
               values ($1, null, $2, $3) returning id`,
              [allocation.invoiceLine.id, allocation.invoiceLine.quantity, movementCost]
            )
          ).rows[0].id;
      allocationByLine.set(allocation.row.line.id, id);
    }

    const returnId = (
      await client.query(
        `insert into ${entry.table}(
           organization_id, branch_id, return_number, ${kind === "sales" ? "sales_invoice_document_id" : "purchase_invoice_document_id"},
           party_id, warehouse_id, return_date, currency_code, exchange_rate, total_amount,
           status, reason, notes, journal_id, created_by, posted_at, source_document_id)
         values ($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,'posted',$11,$12,$13,$14,now(),$15)
         returning id`,
        [
          document.organization_id,
          document.branch_id,
          document.document_number,
          entry.invoice?.id ?? null,
          document.party_id,
          warehouseId,
          document.document_date,
          document.currency_code,
          document.exchange_rate,
          entry.value,
          mixedWarehouses ? "مستورد من Manager — بنوده موزعة على أكثر من مخزن" : "مستورد من Manager",
          document.notes,
          journal.id,
          null,
          document.id,
        ]
      )
    ).rows[0].id;

    for (const row of values) {
      const movement = row.movement;
      const unitCost = Number(movement?.unit_cost ?? 0);
      const conversion = Number(row.line.conversion_to_base || movement?.conversion_to_base || 1);
      const quantity = Number(row.line.quantity);
      const movedQuantity = Number(kind === "sales" ? movement?.quantity_in : movement?.quantity_out);
      const baseQuantity = movedQuantity > 0 ? movedQuantity : round2(quantity * conversion);
      const unitCode = row.line.unit_code || movement?.unit_code || row.line.base_unit || "PCS";
      const lineId = (
        await client.query(
          kind === "sales"
            ? `insert into sales_return_lines(
                 sales_return_id, sales_invoice_allocation_id, product_id, variant_id,
                 returned_quantity, accepted_quantity, rejected_quantity,
                 unit_price, unit_cost, line_total, unit_code, conversion_to_base, base_quantity,
                 stock_movement_id)
               values ($1,$2,$3,$4,$5,$5,0,$6,$7,$8,$9,$10,$11,$12)
               returning id`
            : `insert into purchase_return_lines(
                 purchase_return_id, purchase_invoice_allocation_id, product_id, variant_id,
                 returned_quantity, base_quantity, unit_price, unit_cost, line_total,
                 unit_code, conversion_to_base, stock_movement_id)
               values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
               returning id`,
          kind === "sales"
            ? [
                returnId,
                allocationByLine.get(row.line.id) ?? null,
                row.line.product_id,
                row.line.variant_id,
                quantity,
                round2(row.amount / quantity),
                unitCost,
                row.amount,
                unitCode,
                conversion,
                baseQuantity,
                movement?.id ?? null,
              ]
            : [
                returnId,
                null,
                row.line.product_id,
                row.line.variant_id,
                quantity,
                baseQuantity,
                round2(row.amount / quantity),
                unitCost,
                row.amount,
                unitCode,
                conversion,
                movement?.id ?? null,
              ]
        )
      ).rows[0].id;
      if (movement) {
        await client.query(
          `update stock_movements
              set ${kind === "sales" ? "sales_return_id = $2, sales_return_line_id = $3" : "purchase_return_id = $2, purchase_return_line_id = $3"}
            where id = $1`,
          [movement.id, returnId, lineId]
        );
      }
    }

    await client.query(
      `insert into audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
       values ($1,$2,null,'imported_return.created',$3,$4,$5,$6)`,
      [
        document.organization_id,
        document.branch_id,
        entry.table,
        returnId,
        JSON.stringify({ document: document.document_number, document_total: entry.costTotal }),
        JSON.stringify({ journal: journal.journal_number, total_amount: entry.value, lines: values.length }),
      ]
    );
  }
  await client.query("commit");
} catch (error) {
  await client.query("rollback");
  throw error;
}

const after = await q(`
  select (select count(*) from sales_returns) sales_returns,
         (select count(*) from purchase_returns) purchase_returns,
         (select count(*) from sales_return_lines) sales_lines,
         (select count(*) from purchase_return_lines) purchase_lines,
         (select count(*) from stock_movements) movements,
         (select count(*) from journals) journals,
         (select round(sum(debit),2) from journal_lines) debit_total,
         (select round(sum(credit),2) from journal_lines) credit_total`);
console.log("\nبعد التطبيق:", after[0]);
await client.end();
