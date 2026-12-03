import { IsIn, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export const CUSTOMER_SORTS = ['createdAt', 'orderCount', 'totalSpent', 'lastOrderAt', 'storeSpent'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

/** `GET /admin/customers` — search matches name, email or phone. `source`: website sign-ups or counter-only customers. */
export class AdminCustomersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(CUSTOMER_SORTS)
  sortBy: CustomerSort = 'createdAt';

  @IsOptional()
  @IsIn(['website', 'store'])
  source?: 'website' | 'store';
}
