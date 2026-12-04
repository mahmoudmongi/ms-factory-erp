# Sales and Purchase Returns

## Scope

Migration source: `supabase/migrations/20261204210440_sales_purchase_returns.sql`.

The return workflow is linked to posted invoices and the original fulfillment records. It does not create an unreferenced stock adjustment.

- A customer return is linked to a posted sales invoice allocation and the delivery line that fulfilled it.
- A supplier return is linked to a posted purchase invoice allocation and the accepted goods-receipt line.
- Returnable quantities are calculated per invoice allocation. Draft and posted returns reserve quantities; cancelling a draft releases its reservation.
- Return lines retain the original product variant, price, and cost.

## Customer sales returns

1. Select a posted customer invoice and a receiving warehouse in the same branch.
2. Select one or more invoice/delivery allocations and enter the returned quantity.
3. Split the quantity into restockable and rejected/damaged amounts. The two values must equal the returned quantity.
4. Save a draft. It reserves the selected invoiced quantity but does not change stock or accounts.
5. Post the return to create a customer credit note and inventory/accounting movements.

Posting behavior:

- Restockable quantity is received into the selected warehouse at the original delivery cost and keeps its size/color variant.
- Rejected quantity is recorded on the return but is not added to inventory; its original cost is not reversed.
- The sales credit note debits account 4200 (Sales Returns) and credits 1200 (Accounts Receivable).
- Restockable goods debit the appropriate inventory account (1300, 1320, or 1330) and credit 5100 (Cost of Sales), reversing the original cost only for accepted goods.
- The return date must belong to exactly one open financial period.

## Supplier purchase returns

1. Select a posted supplier invoice.
2. Select a returnable invoice/receipt allocation. A return can only be created for the warehouse that received the original goods.
3. Enter the quantity to send back to the supplier.
4. Save a draft. It reserves the invoice allocation quantity but does not move stock.
5. Post the return. Posting checks actual on-hand stock in the receipt warehouse and refuses to create a negative balance.

Posting behavior:

- Stock is issued out using the receipt line's base-unit conversion, cost, and variant.
- The supplier credit note debits 2100 (Accounts Payable) and credits the appropriate inventory account (1300, 1320, or 1330).
- The invoice-currency return value and returned inventory cost must reconcile within 0.02 in base currency.
- The return date must belong to exactly one open financial period.

## Security and audit

- Return headers and lines are branch-scoped under sales/purchasing read permissions.
- Authenticated clients have read access only; inserts, updates, stock movements, and journal posting are performed through protected RPCs.
- Draft cancellation is available only before posting.
- Each posted return writes an audit event and links its stock movement and journal.

## Validation performed on the current test database

- Customer return: 4 units, 3 accepted and restocked, 1 rejected. The customer credit note posted for 48; accepted inventory and cost-of-sales reversal posted for 15; the stock ledger received 3 units.
- Supplier return: 4 units returned from a 10-unit accepted receipt. The supplier credit note posted for 20; inventory was reduced by 4 units.
- Over-return attempts were rejected for both customer and supplier invoices.
- A supplier return was rejected when the actual on-hand balance was below the requested return quantity.
- Cancelling a sales return draft released its reserved quantity.
- Journal balances, return statuses, stock movements, and post-return available quantities were checked.
- All QA invoices, allocations, return documents, stock movements, journals, temporary accounts, financial period, products, parties, and audit rows were removed. Final QA count checks returned zero.

## Current boundary

These workflows issue credit notes against Accounts Receivable/Payable. They do not automatically pay cash refunds to customers or collect supplier cash refunds. Cash/bank settlement of return credit notes, return authorization/quality approval matrices, and automated return-number sequences remain future work.
