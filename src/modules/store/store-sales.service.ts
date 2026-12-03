import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { pageArgs, paginated } from '../../common/utils/pagination.js';
import { recordStock } from '../../common/utils/stock-ledger.js';
import { normalizeIndianPhone } from '../auth/phone.js';
import { invoicePrefix, nextStoreInvoiceNumber } from '../invoices/invoice-number.js';
import { pricing } from '../products/public-products.service.js';
import type { CreateStoreSaleDto, StoreCustomerDto, StoreSalesQueryDto } from './dto/store.dto.js';
import { istRange } from './ist-days.js';

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

const SALE_DETAIL = {
  id: true,
  invoiceNumber: true,
  status: true,
  customerName: true,
  customerPhone: true,
  subtotal: true,
  discountTotal: true,
  grandTotal: true,
  note: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  customer: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
  enteredBy: { select: { firstName: true, lastName: true } },
  items: {
    orderBy: { id: 'asc' },
    select: { id: true, productId: true, variantId: true, name: true, sku: true, size: true, image: true, listPrice: true, unitPrice: true, quantity: true, gstRate: true },
  },
  payments: { select: { id: true, method: true, amount: true, reference: true } },
} satisfies Prisma.StoreSaleSelect;

const SELLABLE_SELECT = {
  id: true,
  sku: true,
  size: true,
  stock: true,
  reservedStock: true,
  isActive: true,
  priceOverride: true,
  product: {
    select: {
      id: true,
      name: true,
      status: true,
      originalPrice: true,
      discountPrice: true,
      images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { url: true } },
    },
  },
} satisfies Prisma.ProductVariantSelect;

type SellableRow = Prisma.ProductVariantGetPayload<{ select: typeof SELLABLE_SELECT }>;

const toSellable = (v: SellableRow) => ({
  variantId: v.id,
  productId: v.product.id,
  name: v.product.name,
  productStatus: v.product.status,
  image: v.product.images[0]?.url ?? null,
  size: v.size,
  sku: v.sku,
  isActive: v.isActive,
  price: pricing(v.product.originalPrice, v.priceOverride ?? v.product.discountPrice).price,
  stock: v.stock,
  reservedStock: v.reservedStock,
  /** What the counter can sell now (pieces held by unpaid website checkouts excluded). */
  available: Math.max(0, v.stock - v.reservedStock),
});

const fullName = (u: { firstName: string | null; lastName: string | null }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || null;

/** Sales at the shop counter: same stock as the website, own invoice series, optional customer by phone. */
@Injectable()
export class StoreSalesService {
  private readonly prefix: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.prefix = invoicePrefix(config.get<{ prefix?: string }>('invoice')?.prefix);
  }

  /* ───────────── Counter helpers ───────────── */

  /** Sizes to add to a bill: an exact SKU (barcode scan) first, then name/SKU matches. Any product status. */
  async sellable(search: string) {
    const exact = await this.prisma.productVariant.findFirst({ where: { sku: { equals: search, mode: 'insensitive' } }, select: SELLABLE_SELECT });
    const rows = await this.prisma.productVariant.findMany({
      where: {
        ...(exact && { id: { not: exact.id } }),
        OR: [{ sku: { contains: search, mode: 'insensitive' } }, { product: { name: { contains: search, mode: 'insensitive' } } }],
      },
      orderBy: [{ product: { name: 'asc' } }, { createdAt: 'asc' }],
      take: exact ? 19 : 20,
      select: SELLABLE_SELECT,
    });
    return { exactSku: exact ? exact.sku : null, results: [...(exact ? [exact] : []), ...rows].map(toSellable) };
  }

  /** Customer by mobile number (null if new), with what they have bought online and in the shop. */
  async lookupCustomer(rawPhone: string) {
    const phone = normalizeIndianPhone(rawPhone);
    if (!phone) throw new BadRequestException('Enter a valid 10-digit Indian mobile number');
    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, whatsappOptIn: true, passwordHash: true, createdAt: true },
    });
    if (!user) return { phone, customer: null };
    if (user.role !== 'CUSTOMER') throw new BadRequestException('This number belongs to a staff account');

    const [online, store, recent] = await this.prisma.$transaction([
      this.prisma.order.aggregate({
        where: { userId: user.id, status: { in: ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'] } },
        _count: { _all: true },
        _sum: { grandTotal: true },
        _max: { createdAt: true },
      }),
      this.prisma.storeSale.aggregate({
        where: { customerId: user.id, status: 'COMPLETED' },
        _count: { _all: true },
        _sum: { grandTotal: true },
        _max: { createdAt: true },
      }),
      this.prisma.storeSale.findMany({
        where: { customerId: user.id, status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { id: true, invoiceNumber: true, grandTotal: true, createdAt: true, items: { select: { name: true, quantity: true } } },
      }),
    ]);
    return {
      phone,
      customer: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        whatsappOptIn: user.whatsappOptIn,
        createdAt: user.createdAt,
        name: fullName(user),
        /** Has signed up on the website (else added at the counter). */
        hasWebsiteAccount: user.passwordHash !== null,
        online: { orders: online._count._all, spent: online._sum.grandTotal ?? 0, lastAt: online._max.createdAt },
        store: { sales: store._count._all, spent: store._sum.grandTotal ?? 0, lastAt: store._max.createdAt },
        recentStoreSales: recent,
      },
    };
  }

  /* ───────────── Sales ───────────── */

  /**
   * Save a sale: prices checked here, stock taken (never below what unpaid website checkouts hold),
   * customer found/created by phone, invoice numbered from the shop series, stock history written.
   * All in one transaction. Re-sending the same `id` returns the sale already saved.
   */
  async create(dto: CreateStoreSaleDto, actorId: string) {
    const existing = await this.prisma.storeSale.findUnique({ where: { id: dto.id }, select: { id: true } });
    if (existing) return this.get(existing.id);

    const ids = dto.items.map((i) => i.variantId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('The same size is on the bill twice: change its quantity instead');
    const phone = dto.customer ? normalizeIndianPhone(dto.customer.phone) : null;
    if (dto.customer && !phone) throw new BadRequestException("Enter a valid 10-digit Indian mobile number for the customer, or leave it empty");

    try {
      const saleId = await this.prisma.$transaction(async (tx) => {
        const variants = await tx.productVariant.findMany({
          where: { id: { in: ids } },
          select: { ...SELLABLE_SELECT, product: { select: { ...SELLABLE_SELECT.product.select, hsnCode: true, gstRate: true } } },
        });
        const byId = new Map(variants.map((v) => [v.id, v]));

        const lines = dto.items.map((i) => {
          const v = byId.get(i.variantId);
          if (!v) throw new BadRequestException('A product on the bill no longer exists. Remove it and add it again.');
          const listPrice = pricing(v.product.originalPrice, v.priceOverride ?? v.product.discountPrice).price;
          return {
            v,
            quantity: i.quantity,
            listPrice,
            unitPrice: i.unitPrice ?? listPrice,
          };
        });

        const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
        const discount = dto.discount ?? 0;
        if (discount >= subtotal) throw new BadRequestException('The discount must be less than the bill total');
        const grandTotal = subtotal - discount;
        const paid = dto.payments.reduce((s, p) => s + p.amount, 0);
        if (paid !== grandTotal) {
          throw new BadRequestException(`Payments add up to ₹${(paid / 100).toLocaleString('en-IN')}, but the bill is ₹${(grandTotal / 100).toLocaleString('en-IN')}`);
        }

        // Take the stock. Pieces held by unpaid website checkouts can't be sold twice.
        const after = new Map<string, number>();
        for (const l of lines) {
          const rows = await tx.$queryRaw<{ stock: number }[]>`
            UPDATE "ProductVariant" SET "stock" = "stock" - ${l.quantity}, "updatedAt" = NOW()
            WHERE "id" = ${l.v.id}::uuid AND "stock" - "reservedStock" >= ${l.quantity}
            RETURNING "stock"`;
          if (rows.length === 0) {
            const now = await tx.productVariant.findUnique({ where: { id: l.v.id }, select: { stock: true, reservedStock: true } });
            const free = now ? Math.max(0, now.stock - now.reservedStock) : 0;
            const held = now?.reservedStock ? ` (${now.reservedStock} held by a website checkout)` : '';
            throw new BadRequestException(`${l.v.product.name} (${l.v.sku}): only ${free} available${held}`);
          }
          after.set(l.v.id, rows[0].stock);
        }

        const customer = phone && dto.customer ? await this.upsertCustomer(tx, phone, dto.customer) : null;
        const invoiceNumber = await nextStoreInvoiceNumber(tx, new Date(), this.prefix);

        const sale = await tx.storeSale.create({
          data: {
            id: dto.id,
            invoiceNumber,
            customerId: customer?.id ?? null,
            customerName: customer ? fullName(customer) : null,
            customerPhone: phone,
            subtotal,
            discountTotal: discount,
            grandTotal,
            note: dto.note || null,
            enteredById: actorId,
            items: {
              create: lines.map((l) => ({
                productId: l.v.product.id,
                variantId: l.v.id,
                name: l.v.product.name,
                sku: l.v.sku,
                size: l.v.size,
                image: l.v.product.images[0]?.url ?? null,
                listPrice: l.listPrice,
                unitPrice: l.unitPrice,
                quantity: l.quantity,
                hsnCode: l.v.product.hsnCode,
                gstRate: l.v.product.gstRate,
              })),
            },
            payments: { create: dto.payments.map((p) => ({ method: p.method, amount: p.amount, reference: p.reference || null })) },
          },
          select: { id: true },
        });

        await recordStock(
          tx,
          lines.map((l) => ({
            variantId: l.v.id,
            sku: l.v.sku,
            change: -l.quantity,
            stockAfter: after.get(l.v.id)!,
            reason: 'STORE_SALE' as const,
            note: invoiceNumber,
            storeSaleId: sale.id,
            actorId,
          })),
        );
        return sale.id;
      }, TX_OPTIONS);
      return this.get(saleId);
    } catch (e) {
      // Double-click / retry raced the first save: hand back that sale.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.storeSale.findUnique({ where: { id: dto.id }, select: { id: true } });
        if (again) return this.get(again.id);
      }
      throw e;
    }
  }

  /** Cancel a sale (wrong entry, full return): stock goes back, the invoice number stays used and marked cancelled. */
  async cancel(id: string, reason: string, actorId: string) {
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.storeSale.updateMany({
        where: { id, status: 'COMPLETED' },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
      });
      if (moved.count === 0) {
        const sale = await tx.storeSale.findUnique({ where: { id }, select: { status: true } });
        if (!sale) throw new NotFoundException('Sale not found');
        throw new ConflictException('This sale is already cancelled');
      }
      const sale = await tx.storeSale.findUniqueOrThrow({ where: { id }, select: { invoiceNumber: true, items: { select: { variantId: true, quantity: true } } } });
      for (const i of sale.items) {
        if (!i.variantId) continue; // size deleted since: nothing to put back
        const v = await tx.productVariant.update({
          where: { id: i.variantId },
          data: { stock: { increment: i.quantity } },
          select: { id: true, sku: true, stock: true },
        });
        await recordStock(tx, [
          { variantId: v.id, sku: v.sku, change: i.quantity, stockAfter: v.stock, reason: 'STORE_CANCEL', note: `${sale.invoiceNumber}: ${reason}`, storeSaleId: id, actorId },
        ]);
      }
    }, TX_OPTIONS);
    return this.get(id);
  }

  async list(q: StoreSalesQueryDto) {
    const s = q.search?.trim();
    const digits = s?.replace(/\D/g, '') ?? '';
    const where: Prisma.StoreSaleWhereInput = {
      ...(q.status && { status: q.status }),
      ...(q.method && { payments: { some: { method: q.method } } }),
      ...(istRange(q.from, q.to) && { createdAt: istRange(q.from, q.to) }),
      ...(s && {
        OR: [
          { invoiceNumber: { contains: s, mode: 'insensitive' } },
          { customerName: { contains: s, mode: 'insensitive' } },
          ...(digits.length >= 4 ? [{ customerPhone: { contains: digits.slice(-10) } }] : []),
          { items: { some: { OR: [{ sku: { contains: s, mode: 'insensitive' } }, { name: { contains: s, mode: 'insensitive' } }] } } },
        ],
      }),
    };
    const [rows, total, sums] = await this.prisma.$transaction([
      this.prisma.storeSale.findMany({
        where,
        orderBy: { createdAt: q.sortOrder },
        ...pageArgs(q.page, q.limit),
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          customerName: true,
          customerPhone: true,
          grandTotal: true,
          discountTotal: true,
          createdAt: true,
          items: { select: { quantity: true, name: true } },
          payments: { select: { method: true, amount: true } },
        },
      }),
      this.prisma.storeSale.count({ where }),
      this.prisma.storeSale.aggregate({ where: { ...where, status: 'COMPLETED' }, _sum: { grandTotal: true }, _count: { _all: true } }),
    ]);
    const data = rows.map(({ items, ...r }) => ({
      ...r,
      itemCount: items.reduce((n, i) => n + i.quantity, 0),
      firstItem: items[0]?.name ?? null,
    }));
    return { ...paginated(data, total, q.page, q.limit), totals: { sales: sums._count._all, revenue: sums._sum.grandTotal ?? 0 } };
  }

  async get(id: string) {
    const sale = await this.prisma.storeSale.findUnique({ where: { id }, select: SALE_DETAIL });
    if (!sale) throw new NotFoundException('Sale not found');
    return { ...sale, enteredBy: sale.enteredBy ? fullName(sale.enteredBy) : null };
  }

  /**
   * Find the customer by phone or add them. A customer who signed up on the website keeps the
   * details they entered (only blanks are filled in); one added at the counter is updated.
   */
  private async upsertCustomer(tx: Prisma.TransactionClient, phone: string, c: StoreCustomerDto) {
    const user = await tx.user.findUnique({ where: { phone }, select: { id: true, role: true, firstName: true, lastName: true, email: true, passwordHash: true } });
    if (user && user.role !== 'CUSTOMER') throw new BadRequestException('This number belongs to a staff account');

    if (c.email) {
      const owner = await tx.user.findUnique({ where: { email: c.email }, select: { id: true } });
      if (owner && owner.id !== user?.id) throw new BadRequestException('This email belongs to another customer. Leave it empty or check it.');
    }

    if (!user) {
      if (!c.firstName) throw new BadRequestException("Enter the new customer's name");
      return tx.user.create({
        data: { phone, firstName: c.firstName, lastName: c.lastName || null, email: c.email || null, role: 'CUSTOMER', whatsappOptIn: c.whatsappOptIn ?? false },
        select: { id: true, firstName: true, lastName: true },
      });
    }

    const counterOnly = user.passwordHash === null;
    const pick = (incoming: string | undefined, current: string | null) => (incoming && (counterOnly || !current) ? incoming : undefined);
    return tx.user.update({
      where: { id: user.id },
      data: {
        firstName: pick(c.firstName, user.firstName),
        lastName: pick(c.lastName, user.lastName),
        email: pick(c.email, user.email),
        ...(c.whatsappOptIn !== undefined && { whatsappOptIn: c.whatsappOptIn }),
      },
      select: { id: true, firstName: true, lastName: true },
    });
  }
}
