import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const STORE_PAYMENT_METHODS = ['CASH', 'UPI', 'CARD'] as const;
export const STOCK_REASONS = [
  'OPENING',
  'RECEIVED',
  'ADJUSTMENT',
  'MANUAL_EDIT',
  'ONLINE_SALE',
  'ONLINE_CANCEL',
  'ONLINE_RETURN',
  'STORE_SALE',
  'STORE_CANCEL',
] as const;

/** Most lines on one bill. */
export const MAX_SALE_LINES = 50;

/* ───────────── New sale ───────────── */

export class StoreSaleItemDto {
  @IsUUID()
  variantId!: string;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity!: number;

  /** Price per piece in paise; defaults to the catalogue price. Lets the counter honour a bargained price. */
  @IsOptional()
  @IsInt()
  @Min(1)
  unitPrice?: number;
}

export class StoreSalePaymentDto {
  @IsIn(STORE_PAYMENT_METHODS)
  method!: (typeof STORE_PAYMENT_METHODS)[number];

  /** Paise. */
  @IsInt()
  @Min(1)
  amount!: number;

  /** UPI transaction ID / card slip number. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  reference?: string;
}

export class StoreCustomerDto {
  /** Indian mobile; looked up first, created if new. */
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  firstName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  lastName?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() || undefined : value))
  @IsEmail()
  email?: string;

  /** Agreed to receive offers on WhatsApp. */
  @IsOptional()
  @IsBoolean()
  whatsappOptIn?: boolean;
}

export class CreateStoreSaleDto {
  /** Made by the browser when the bill is started: sending the same id twice returns the first sale (no double sale on a retry). */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ type: [StoreSaleItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SALE_LINES)
  @ValidateNested({ each: true })
  @Type(() => StoreSaleItemDto)
  items!: StoreSaleItemDto[];

  /** Discount on the whole bill, paise. */
  @IsOptional()
  @IsInt()
  @Min(0)
  discount?: number;

  /** Must add up to the bill total. */
  @ApiProperty({ type: [StoreSalePaymentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => StoreSalePaymentDto)
  payments!: StoreSalePaymentDto[];

  @ApiPropertyOptional({ type: StoreCustomerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => StoreCustomerDto)
  customer?: StoreCustomerDto;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelStoreSaleDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class StoreSalesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['COMPLETED', 'CANCELLED'])
  status?: 'COMPLETED' | 'CANCELLED';

  @IsOptional()
  @IsIn(STORE_PAYMENT_METHODS)
  method?: (typeof STORE_PAYMENT_METHODS)[number];

  /** YYYY-MM-DD, India time, inclusive. */
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;
}

export class SellableQueryDto {
  /** Name or SKU (a barcode scan is an exact SKU). */
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  search!: string;
}

export class CustomerLookupQueryDto {
  @IsString()
  @IsNotEmpty()
  phone!: string;
}

/* ───────────── Stock ───────────── */

export const STOCK_FILTERS = ['all', 'low', 'out', 'in'] as const;
export const STOCK_SORTS = ['name', 'available', 'updatedAt'] as const;

export class StockQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(STOCK_FILTERS)
  filter: (typeof STOCK_FILTERS)[number] = 'all';

  @IsOptional()
  @IsIn(STOCK_SORTS)
  sortBy: (typeof STOCK_SORTS)[number] = 'name';

  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class ReceiveStockItemDto {
  @IsUUID()
  variantId!: string;

  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;
}

export class ReceiveStockDto {
  @ApiProperty({ type: [ReceiveStockItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReceiveStockItemDto)
  items!: ReceiveStockItemDto[];

  /** e.g. supplier / bill number. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class AdjustStockDto {
  @IsUUID()
  variantId!: string;

  /** + found / recount up, − damaged / lost. */
  @IsInt()
  @NotEquals(0)
  @Min(-10000)
  @Max(10000)
  change!: number;

  /** Why: "Damaged", "Recount", … */
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  note!: string;
}

export class StockMovementsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsOptional()
  @IsIn(STOCK_REASONS)
  reason?: (typeof STOCK_REASONS)[number];

  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;
}

/* ───────────── Reports ───────────── */

export class StoreReportQueryDto {
  /** YYYY-MM-DD, India time, inclusive. */
  @Matches(DAY)
  from!: string;

  @Matches(DAY)
  to!: string;
}
