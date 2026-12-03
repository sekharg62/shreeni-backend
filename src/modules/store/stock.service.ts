import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { pageArgs, paginated } from '../../common/utils/pagination.js';
import { recordStock } from '../../common/utils/stock-ledger.js';
import type { AdjustStockDto, ReceiveStockDto, StockMovementsQueryDto, StockQueryDto } from './dto/store.dto.js';
import { istRange } from './ist-days.js';

/** "Low stock" = 1 or 2 pieces left to sell (most sarees are one or two of a kind). */
export const LOW_STOCK_AT = 2;

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

type StockRow = {
  variantId: string;
  sku: string;
  size: string;
  isActive: boolean;
  stock: number;
  reservedStock: number;
  available: number;
  price: number;
  productId: string;
  productName: string;
  productStatus: string;
  categoryName: string | null;
  image: string | null;
  updatedAt: Date;
  total: bigint;
};

const SORT_SQL = {
  name: Prisma.sql`p."name" ASC, v."size" ASC`,
  available: Prisma.sql`(v."stock" - v."reservedStock") ASC, p."name" ASC`,
  updatedAt: Prisma.sql`v."updatedAt" DESC`,
} as const;

/** Stock of every size: one count shared by the shop and the website, with its full history. */
@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: StockQueryDto) {
    const where = this.whereSql(q);
    const filterSql =
      q.filter === 'out'
        ? Prisma.sql`AND v."stock" - v."reservedStock" <= 0`
        : q.filter === 'low'
          ? Prisma.sql`AND v."stock" - v."reservedStock" BETWEEN 1 AND ${LOW_STOCK_AT}`
          : q.filter === 'in'
            ? Prisma.sql`AND v."stock" - v."reservedStock" > 0`
            : Prisma.empty;

    const rows = await this.prisma.$queryRaw<StockRow[]>`
      SELECT v."id" AS "variantId", v."sku", v."size", v."isActive", v."stock", v."reservedStock",
             GREATEST(v."stock" - v."reservedStock", 0)::int AS "available",
             LEAST(p."originalPrice", COALESCE(v."priceOverride", p."discountPrice", p."originalPrice"))::int AS "price",
             p."id" AS "productId", p."name" AS "productName", p."status"::text AS "productStatus",
             c."name" AS "categoryName",
             (SELECT i."url" FROM "ProductImage" i WHERE i."productId" = p."id"
               ORDER BY i."isPrimary" DESC, i."sortOrder" ASC LIMIT 1) AS "image",
             v."updatedAt",
             COUNT(*) OVER() AS "total"
      FROM "ProductVariant" v
      JOIN "Product" p ON p."id" = v."productId"
      LEFT JOIN "Category" c ON c."id" = p."categoryId"
      WHERE TRUE ${where} ${filterSql}
      ORDER BY ${SORT_SQL[q.sortBy]}, v."id"
      LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`;

    const [summary] = await this.prisma.$queryRaw<
      { sizes: bigint; units: bigint; out: bigint; low: bigint; value: bigint | null }[]
    >`
      SELECT COUNT(*) AS "sizes",
             COALESCE(SUM(GREATEST(v."stock", 0)), 0) AS "units",
             COUNT(*) FILTER (WHERE v."stock" - v."reservedStock" <= 0) AS "out",
             COUNT(*) FILTER (WHERE v."stock" - v."reservedStock" BETWEEN 1 AND ${LOW_STOCK_AT}) AS "low",
             SUM(GREATEST(v."stock", 0)::bigint * LEAST(p."originalPrice", COALESCE(v."priceOverride", p."discountPrice", p."originalPrice"))) AS "value"
      FROM "ProductVariant" v
      JOIN "Product" p ON p."id" = v."productId"
      WHERE v."isActive" = TRUE AND p."status" <> 'DISCONTINUED'`;

    const total = rows.length ? Number(rows[0].total) : 0;
    const data = rows.map((r) => ({ ...r, total: undefined }));
    return {
      ...paginated(data, total, q.page, q.limit),
      /** Active sizes of products still on sale. Value at today's selling prices. */
      summary: {
        sizes: Number(summary.sizes),
        units: Number(summary.units),
        outOfStock: Number(summary.out),
        lowStock: Number(summary.low),
        value: Number(summary.value ?? 0),
        lowStockAt: LOW_STOCK_AT,
      },
    };
  }

  /** A delivery came in: add the pieces to each size. */
  async receive(dto: ReceiveStockDto, actorId: string) {
    const ids = dto.items.map((i) => i.variantId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('The same size is listed twice');
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.productVariant.count({ where: { id: { in: ids } } });
      if (found !== ids.length) throw new NotFoundException('A size on this delivery no longer exists. Reload and try again.');
      const out: { variantId: string; sku: string; stock: number }[] = [];
      for (const i of dto.items) {
        const v = await tx.productVariant.update({
          where: { id: i.variantId },
          data: { stock: { increment: i.quantity } },
          select: { id: true, sku: true, stock: true },
        });
        await recordStock(tx, [{ variantId: v.id, sku: v.sku, change: i.quantity, stockAfter: v.stock, reason: 'RECEIVED', note: dto.note, actorId }]);
        out.push({ variantId: v.id, sku: v.sku, stock: v.stock });
      }
      return { updated: out };
    }, TX_OPTIONS);
  }

  /** Correct a count (damaged, lost, recount). Can't go below zero or below what website checkouts hold. */
  async adjust(dto: AdjustStockDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; sku: string; stock: number }[]>`
        UPDATE "ProductVariant" SET "stock" = "stock" + ${dto.change}, "updatedAt" = NOW()
        WHERE "id" = ${dto.variantId}::uuid AND "stock" + ${dto.change} >= GREATEST("reservedStock", 0)
        RETURNING "id", "sku", "stock"`;
      if (rows.length === 0) {
        const v = await tx.productVariant.findUnique({ where: { id: dto.variantId }, select: { stock: true, reservedStock: true } });
        if (!v) throw new NotFoundException('Size not found');
        throw new BadRequestException(
          v.reservedStock > 0
            ? `Only ${v.stock} in stock, ${v.reservedStock} of them held by website checkouts: you can remove at most ${Math.max(0, v.stock - v.reservedStock)}`
            : `Only ${v.stock} in stock: you can remove at most ${v.stock}`,
        );
      }
      const v = rows[0];
      await recordStock(tx, [{ variantId: v.id, sku: v.sku, change: dto.change, stockAfter: v.stock, reason: 'ADJUSTMENT', note: dto.note, actorId }]);
      return { variantId: v.id, sku: v.sku, stock: v.stock };
    }, TX_OPTIONS);
  }

  /** Stock history, newest first: one size, one reason, or everything. */
  async movements(q: StockMovementsQueryDto) {
    const s = q.search?.trim();
    const range = istRange(q.from, q.to);
    const where: Prisma.StockMovementWhereInput = {
      ...(q.variantId && { variantId: q.variantId }),
      ...(q.reason && { reason: q.reason }),
      ...(range && { createdAt: range }),
      ...(s && {
        OR: [
          { sku: { contains: s, mode: 'insensitive' } },
          { note: { contains: s, mode: 'insensitive' } },
          { variant: { product: { name: { contains: s, mode: 'insensitive' } } } },
        ],
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: [{ createdAt: q.sortOrder }, { id: q.sortOrder }],
        ...pageArgs(q.page, q.limit),
        select: {
          id: true,
          sku: true,
          change: true,
          stockAfter: true,
          reason: true,
          note: true,
          createdAt: true,
          variant: { select: { id: true, size: true, product: { select: { id: true, name: true } } } },
          order: { select: { id: true, orderNumber: true } },
          storeSale: { select: { id: true, invoiceNumber: true } },
          actor: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    const data = rows.map(({ actor, ...r }) => ({ ...r, actor: actor ? [actor.firstName, actor.lastName].filter(Boolean).join(' ') || 'Admin' : null }));
    return paginated(data, total, q.page, q.limit);
  }

  private whereSql(q: StockQueryDto): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    const s = q.search?.trim();
    if (s) {
      const like = `%${s.replace(/[\\%_]/g, '\\$&')}%`;
      parts.push(Prisma.sql`AND (v."sku" ILIKE ${like} OR p."name" ILIKE ${like})`);
    }
    if (q.categoryId) parts.push(Prisma.sql`AND p."categoryId" = ${q.categoryId}::uuid`);
    return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
  }
}
