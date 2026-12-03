import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { StockController, StoreSalesController } from './store.controller.js';
import { StockService } from './stock.service.js';
import { StoreReportsService } from './store-reports.service.js';
import { StoreSalesService } from './store-sales.service.js';

/** The physical shop: counter sales (own invoice series), shared stock and reports. Admin only. */
@Module({
  imports: [InvoicesModule],
  controllers: [StoreSalesController, StockController],
  providers: [StoreSalesService, StockService, StoreReportsService],
})
export class StoreModule {}
