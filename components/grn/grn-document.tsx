import { formatCalendarDate, formatDateTime, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import type { GrnDetail } from "@/lib/grn/queries";

/**
 * The GRN document (SRS FR-GRN-02/03, Appendix B): an INTERNAL receiving
 * record. It shows buying prices (owner-only) but never selling prices,
 * shop details or profit. Used both on screen and for printing.
 */
export function GrnDocument({ grn }: { grn: GrnDetail }) {
  const money = (value: string) => formatMoney(value, grn.currency);
  const hasDiscrepancy = grn.lines.some((l) => Number(l.damaged) > 0 || Number(l.rejected) > 0 || Number(l.short) > 0 || l.note);
  const credited = grn.adjustments.filter((a) => a.status === "POSTED");

  return (
    <article className="grn-document rounded-xl border bg-white p-5 text-[13px] text-neutral-900 sm:p-8 print:rounded-none print:border-0 print:p-0" data-testid="grn-document">
      <header className="flex flex-col gap-4 border-b border-neutral-300 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-lg font-semibold">{grn.businessName ?? "Retail Distribution"}</p>
          <p className="text-neutral-600">Goods Received Note: internal receiving record</p>
        </div>
        <div className="text-left sm:text-right">
          <p className="text-xl font-semibold tracking-tight" data-testid="grn-doc-number">
            {grn.number}
          </p>
          {grn.status === "VOIDED" && <p className="mt-1 inline-block rounded border border-neutral-900 px-2 py-0.5 text-xs font-bold tracking-widest">VOID</p>}
        </div>
      </header>

      <section className="grid gap-x-8 gap-y-3 border-b border-neutral-300 py-4 sm:grid-cols-2">
        <dl className="grid grid-cols-[9rem_1fr] gap-y-1">
          <dt className="text-neutral-600">Supplier</dt>
          <dd className="font-medium">{grn.supplier.name}</dd>
          {grn.supplier.address && (
            <>
              <dt className="text-neutral-600">Address</dt>
              <dd className="whitespace-pre-line">{grn.supplier.address}</dd>
            </>
          )}
          {grn.supplier.phone && (
            <>
              <dt className="text-neutral-600">Phone</dt>
              <dd>{grn.supplier.phone}</dd>
            </>
          )}
          {grn.supplier.registrationNo && (
            <>
              <dt className="text-neutral-600">Registration no.</dt>
              <dd>{grn.supplier.registrationNo}</dd>
            </>
          )}
        </dl>
        <dl className="grid grid-cols-[9rem_1fr] gap-y-1">
          <dt className="text-neutral-600">Purchase</dt>
          <dd className="font-medium">
            {grn.purchase.number} ({formatCalendarDate(grn.purchase.date)})
          </dd>
          {grn.purchase.supplierInvoiceRef && (
            <>
              <dt className="text-neutral-600">Supplier bill</dt>
              <dd>{grn.purchase.supplierInvoiceRef}</dd>
            </>
          )}
          {grn.deliveryReference && (
            <>
              <dt className="text-neutral-600">Delivery note</dt>
              <dd>{grn.deliveryReference}</dd>
            </>
          )}
          <dt className="text-neutral-600">Received</dt>
          <dd>{formatDateTime(grn.receivedAt, grn.timezone)}</dd>
          <dt className="text-neutral-600">Received by</dt>
          <dd>{grn.receivedBy}</dd>
        </dl>
      </section>

      <div className="overflow-x-auto py-4 print:overflow-visible">
        <table className="w-full min-w-[720px] border-collapse print:min-w-0" data-testid="grn-doc-lines">
          <thead>
            <tr className="border-b border-neutral-400 text-left text-[11px] tracking-wide text-neutral-600 uppercase">
              <th className="py-2 pr-2 font-medium">#</th>
              <th className="py-2 pr-2 font-medium">Product</th>
              <th className="py-2 pr-2 text-right font-medium">Ordered</th>
              <th className="py-2 pr-2 text-right font-medium">Received</th>
              <th className="py-2 pr-2 text-right font-medium">Accepted</th>
              <th className="py-2 pr-2 text-right font-medium">Damaged / rejected</th>
              <th className="py-2 pr-2 text-right font-medium">Short</th>
              <th className="py-2 pr-2 text-right font-medium">Unit price</th>
              <th className="py-2 text-right font-medium">Accepted value</th>
            </tr>
          </thead>
          <tbody>
            {grn.lines.map((line) => (
              <tr key={line.id} className="border-b border-neutral-200 align-top">
                <td className="py-2 pr-2 tabular-nums">{line.lineNo}</td>
                <td className="py-2 pr-2">
                  <span className="block font-medium">{line.nameEn}</span>
                  {line.nameSi && (
                    <span className="block" lang="si">
                      {line.nameSi}
                    </span>
                  )}
                  <span className="block text-[11px] text-neutral-600">
                    {[line.sku, `batch ${line.batchNumber}`].filter(Boolean).join(" · ")}
                  </span>
                </td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">
                  {formatQuantity(line.ordered)} {line.unit}
                </td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">{formatQuantity(line.received)}</td>
                <td className="py-2 pr-2 text-right font-medium whitespace-nowrap tabular-nums">{formatQuantity(line.accepted)}</td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">
                  {formatQuantity(line.damaged)} / {formatQuantity(line.rejected)}
                </td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">
                  {formatQuantity(line.short)}
                  {line.closesLine && <span className="block text-[11px] text-neutral-600">closed</span>}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{formatUnitPrice(line.unitCost)}</td>
                <td className="py-2 text-right tabular-nums">{money(line.acceptedValue)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-neutral-400 font-semibold">
              <td colSpan={3} className="py-2 pr-2 text-right">
                Totals
              </td>
              <td className="py-2 pr-2 text-right tabular-nums" data-testid="grn-doc-total-received">
                {formatQuantity(grn.totals.received)}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums" data-testid="grn-doc-total-accepted">
                {formatQuantity(grn.totals.accepted)}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">
                {formatQuantity(grn.totals.damaged)} / {formatQuantity(grn.totals.rejected)}
              </td>
              <td colSpan={2} />
              <td className="py-2 text-right tabular-nums" data-testid="grn-doc-total-value">
                {money(grn.totals.acceptedValue)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {(hasDiscrepancy || grn.notes || credited.length > 0) && (
        <section className="flex flex-col gap-2 border-t border-neutral-300 py-4">
          <h3 className="text-sm font-semibold">Notes and discrepancies</h3>
          {grn.notes && <p className="whitespace-pre-line">{grn.notes}</p>}
          <ul className="flex flex-col gap-1" data-testid="grn-doc-discrepancies">
            {grn.lines
              .filter((l) => Number(l.damaged) > 0 || Number(l.rejected) > 0 || Number(l.short) > 0 || l.note)
              .map((l) => (
                <li key={l.id}>
                  <span className="font-medium">{l.nameEn}:</span>{" "}
                  {[
                    Number(l.damaged) > 0 ? `${formatQuantity(l.damaged)} damaged` : null,
                    Number(l.rejected) > 0 ? `${formatQuantity(l.rejected)} rejected` : null,
                    Number(l.short) > 0 ? `${formatQuantity(l.short)} short${l.closesLine ? " (closed: will not be delivered)" : " (still outstanding)"}` : null,
                    l.note,
                  ]
                    .filter(Boolean)
                    .join("; ")}
                </li>
              ))}
          </ul>
          {credited.length > 0 && (
            <p className="text-neutral-700">
              Deducted from the supplier balance:{" "}
              {credited.map((a) => `${money(a.amount)} (${a.type === "GRN_SHORTAGE" ? "shortage" : "damaged/rejected"})`).join(", ")}.
            </p>
          )}
        </section>
      )}

      {grn.voided && (
        <p className="border-t border-neutral-300 py-3 font-medium">
          Voided on {formatDateTime(grn.voided.at, grn.timezone)} by {grn.voided.by}. Reason: {grn.voided.reason}
        </p>
      )}

      <footer className="mt-8 grid grid-cols-1 gap-8 sm:grid-cols-3 print:grid-cols-3">
        {["Received by", "Checked by", "Supplier representative"].map((role) => (
          <div key={role} className="flex flex-col gap-1">
            <span className="h-10 border-b border-neutral-500" aria-hidden />
            <span className="text-[11px] text-neutral-600">{role}: name, signature, date</span>
          </div>
        ))}
      </footer>
    </article>
  );
}
