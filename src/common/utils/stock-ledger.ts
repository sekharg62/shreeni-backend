import type { Prisma, StockReason } from '../../generated/prisma/client.js';

export type StockEntry = {
  variantId: string;
  sku: string;
  /** + in, − out. Zero changes are skipped. */
  change: number;
  stockAfter: number;
  reason: StockReason;
  note?: string | null;
  orderId?: string | null;
  storeSaleId?: string | null;
  actorId?: string | null;
};

/**
 * Write stock-history rows. Call it in the SAME transaction that changed the stock, after the
 * update (so `stockAfter` is the value the update returned): the count and its history never disagree.
 */
export async function recordStock(tx: Pick<Prisma.TransactionClient, "stockMovement">, entries: StockEntry[]): Promise<void> {
  const data = entries
    .filter((e) => e.change !== 0)
    .map((e) => ({
      variantId: e.variantId,
      sku: e.sku,
      change: e.change,
      stockAfter: e.stockAfter,
      reason: e.reason,
      note: e.note ? e.note.slice(0, 300) : null,
      orderId: e.orderId ?? null,
      storeSaleId: e.storeSaleId ?? null,
      actorId: e.actorId ?? null,
    }));
  if (data.length) await tx.stockMovement.createMany({ data });
}
