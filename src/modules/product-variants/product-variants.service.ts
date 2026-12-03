import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ensureProduct } from '../../common/utils/catalog-checks.js';
import { recordStock } from '../../common/utils/stock-ledger.js';
import type {
  CreateProductVariantDto,
  ReplaceProductVariantDto,
  UpdateProductVariantDto,
} from './dto/product-variant.dto.js';

@Injectable()
export class ProductVariantsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(productId: string) {
    await ensureProduct(this.prisma, productId);
    return this.prisma.productVariant.findMany({
      where: { productId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(productId: string, id: string) {
    const variant = await this.prisma.productVariant.findFirst({ where: { id, productId } });
    if (!variant) throw new NotFoundException(`Variant ${id} not found on product ${productId}`);
    return variant;
  }

  async create(productId: string, dto: CreateProductVariantDto, actorId: string | null = null) {
    await ensureProduct(this.prisma, productId);
    return this.prisma.$transaction(async (tx) => {
      const v = await tx.productVariant.create({ data: { ...dto, productId } });
      await recordStock(tx, [{ variantId: v.id, sku: v.sku, change: v.stock, stockAfter: v.stock, reason: 'OPENING', actorId }]);
      return v;
    });
  }

  async replace(productId: string, id: string, dto: ReplaceProductVariantDto, actorId: string | null = null) {
    const { expectedStock, ...data } = dto;
    return this.write(productId, id, expectedStock, actorId, {
      size: data.size,
      sku: data.sku,
      stock: data.stock ?? 0,
      priceOverride: data.priceOverride ?? null,
      isActive: data.isActive ?? true,
    });
  }

  async update(productId: string, id: string, dto: UpdateProductVariantDto, actorId: string | null = null) {
    const { expectedStock, ...data } = dto;
    return this.write(productId, id, expectedStock, actorId, data);
  }

  async setActive(productId: string, id: string, isActive: boolean) {
    await this.findOne(productId, id);
    return this.prisma.productVariant.update({ where: { id }, data: { isActive } });
  }

  async remove(productId: string, id: string) {
    await this.findOne(productId, id);
    // Cart items drop the variant link; past OrderItems keep their snapshot (FK SetNull).
    return this.prisma.productVariant.delete({ where: { id } });
  }

  /**
   * Save a size. The shop and the website sell from this same stock, so a product editor that
   * was opened before a sale must not put the sold units back:
   * - `expectedStock` (what the editor showed) differs from the live stock and the admin didn't
   *   touch the stock field → the live stock is kept;
   * - the admin did change it → refused, so they can reload and re-enter it.
   * The update only applies if nobody changed the stock in between, and the change is logged.
   */
  private async write(
    productId: string,
    id: string,
    expectedStock: number | undefined,
    actorId: string | null,
    data: Prisma.ProductVariantUpdateInput & { stock?: number },
  ) {
    const current = await this.findOne(productId, id);
    if (data.stock !== undefined && expectedStock !== undefined && expectedStock !== current.stock) {
      if (data.stock === expectedStock) delete data.stock;
      else {
        throw new ConflictException(
          `The stock of ${current.sku} changed to ${current.stock} while you were editing (a sale or delivery). Reload the product and enter the stock again.`,
        );
      }
    }
    if (data.stock !== undefined) this.assertStock(data.stock, current.reservedStock);

    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.productVariant.updateMany({ where: { id, stock: current.stock }, data });
      if (moved.count === 0) throw new ConflictException('This size was just sold or restocked. Reload and try again.');
      const v = await tx.productVariant.findUniqueOrThrow({ where: { id } });
      await recordStock(tx, [
        { variantId: v.id, sku: v.sku, change: v.stock - current.stock, stockAfter: v.stock, reason: 'MANUAL_EDIT', note: 'Product editor', actorId },
      ]);
      return v;
    });
  }

  /** reservedStock is held by in-progress checkouts and can't be oversold. */
  private assertStock(stock: number, reservedStock: number) {
    if (stock < reservedStock) {
      throw new BadRequestException(
        `stock (${stock}) can't be lower than the ${reservedStock} unit(s) currently reserved in checkouts`,
      );
    }
  }
}
