import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { StoreReportQueryDto } from './dto/store.dto.js';
import { istRange } from './ist-days.js';

/** Website orders that count as sales (paid and not cancelled/returned). */
const ONLINE_SOLD = ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'];

/** Shop vs website: totals, the cash-drawer summary, a day-by-day series and best sellers. */
@Injectable()
export class StoreReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(q: StoreReportQueryDto) {
    const range = istRange(q.from, q.to, 366)!;
    const { gte, lt } = range as { gte: Date; lt: Date };
    const onlineStatuses = Prisma.join(ONLINE_SOLD);

    const [store, cancelled, payments, online, daily, top, slow] = await Promise.all([
      this.prisma.storeSale.aggregate({
        where: { status: 'COMPLETED', createdAt: range },
        _count: { _all: true },
        _sum: { grandTotal: true, discountTotal: true },
      }),
      this.prisma.storeSale.count({ where: { status: 'CANCELLED', createdAt: range } }),
      this.prisma.storeSalePayment.groupBy({
        by: ['method'],
        where: { sale: { status: 'COMPLETED', createdAt: range } },
        orderBy: { method: 'asc' },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.order.aggregate({
        where: { status: { in: ONLINE_SOLD as never[] }, createdAt: range },
        _count: { _all: true },
        _sum: { grandTotal: true },
      }),
      this.prisma.$queryRaw<{ day: string; storeSales: number; storeRevenue: number; onlineOrders: number; onlineRevenue: number }[]>`
        WITH s AS (
          SELECT to_char("createdAt" + interval '5 hours 30 minutes', 'YYYY-MM-DD') AS day, COUNT(*)::int AS n, SUM("grandTotal")::bigint AS amt
          FROM "StoreSale" WHERE "status" = 'COMPLETED' AND "createdAt" >= ${gte} AND "createdAt" < ${lt} GROUP BY 1
        ), o AS (
          SELECT to_char("createdAt" + interval '5 hours 30 minutes', 'YYYY-MM-DD') AS day, COUNT(*)::int AS n, SUM("grandTotal")::bigint AS amt
          FROM "Order" WHERE "status"::text IN (${onlineStatuses}) AND "createdAt" >= ${gte} AND "createdAt" < ${lt} GROUP BY 1
        )
        SELECT COALESCE(s.day, o.day) AS "day",
               COALESCE(s.n, 0) AS "storeSales", COALESCE(s.amt, 0)::int AS "storeRevenue",
               COALESCE(o.n, 0) AS "onlineOrders", COALESCE(o.amt, 0)::int AS "onlineRevenue"
        FROM s FULL OUTER JOIN o ON o.day = s.day
        ORDER BY 1`,
      // Pieces and takings per product, before bill-level discounts.
      this.prisma.$queryRaw<{ productId: string | null; name: string; storeQty: number; onlineQty: number; revenue: number }[]>`
        WITH lines AS (
          SELECT i."productId", i."name", i."quantity" AS store, 0 AS online, i."unitPrice" * i."quantity" AS amt
          FROM "StoreSaleItem" i JOIN "StoreSale" s ON s."id" = i."saleId"
          WHERE s."status" = 'COMPLETED' AND s."createdAt" >= ${gte} AND s."createdAt" < ${lt}
          UNION ALL
          SELECT i."productId", i."name", 0, i."quantity", i."unitPrice" * i."quantity"
          FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
          WHERE o."status"::text IN (${onlineStatuses}) AND o."createdAt" >= ${gte} AND o."createdAt" < ${lt}
        )
        SELECT "productId", MAX("name") AS "name", SUM(store)::int AS "storeQty", SUM(online)::int AS "onlineQty", SUM(amt)::int AS "revenue"
        FROM lines GROUP BY "productId", CASE WHEN "productId" IS NULL THEN "name" END
        ORDER BY SUM(store) + SUM(online) DESC, SUM(amt) DESC
        LIMIT 10`,
      // In stock but nothing sold in the period: candidates for a discount or a display change.
      this.prisma.$queryRaw<{ productId: string; name: string; units: number; lastSoldAt: Date | null }[]>`
        SELECT p."id" AS "productId", p."name", SUM(v."stock")::int AS "units",
               GREATEST(
                 (SELECT MAX(s."createdAt") FROM "StoreSaleItem" i JOIN "StoreSale" s ON s."id" = i."saleId" WHERE i."productId" = p."id" AND s."status" = 'COMPLETED'),
                 (SELECT MAX(o."createdAt") FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId" WHERE i."productId" = p."id" AND o."status"::text IN (${onlineStatuses}))
               ) AS "lastSoldAt"
        FROM "Product" p JOIN "ProductVariant" v ON v."productId" = p."id"
        WHERE p."status" <> 'DISCONTINUED' AND v."isActive" = TRUE AND v."stock" > 0
          AND NOT EXISTS (SELECT 1 FROM "StoreSaleItem" i JOIN "StoreSale" s ON s."id" = i."saleId"
                          WHERE i."productId" = p."id" AND s."status" = 'COMPLETED' AND s."createdAt" >= ${gte} AND s."createdAt" < ${lt})
          AND NOT EXISTS (SELECT 1 FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
                          WHERE i."productId" = p."id" AND o."status"::text IN (${onlineStatuses}) AND o."createdAt" >= ${gte} AND o."createdAt" < ${lt})
        GROUP BY p."id", p."name"
        ORDER BY "lastSoldAt" ASC NULLS FIRST, SUM(v."stock") DESC
        LIMIT 10`,
    ]);

    const byMethod = { CASH: 0, UPI: 0, CARD: 0 };
    for (const p of payments) byMethod[p.method] = p._sum.amount ?? 0;
    const storeRevenue = store._sum.grandTotal ?? 0;
    const onlineRevenue = online._sum.grandTotal ?? 0;

    return {
      from: q.from,
      to: q.to,
      store: {
        sales: store._count._all,
        revenue: storeRevenue,
        discounts: store._sum.discountTotal ?? 0,
        cancelled,
        /** What should be in the drawer / bank for this period. */
        payments: byMethod,
      },
      online: { orders: online._count._all, revenue: onlineRevenue },
      total: { revenue: storeRevenue + onlineRevenue, sales: store._count._all + online._count._all },
      daily,
      topProducts: top,
      slowMovers: slow,
    };
  }
}
