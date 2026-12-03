import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import { AdminOnly } from '../../common/authz/admin-only.decorator.js';
import type { AuthenticatedRequest } from '../../common/authz/auth-user.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import {
  AdjustStockDto,
  CancelStoreSaleDto,
  CreateStoreSaleDto,
  CustomerLookupQueryDto,
  ReceiveStockDto,
  SellableQueryDto,
  StockMovementsQueryDto,
  StockQueryDto,
  StoreReportQueryDto,
  StoreSalesQueryDto,
} from './dto/store.dto.js';
import { StockService } from './stock.service.js';
import { StoreReportsService } from './store-reports.service.js';
import { StoreSalesService } from './store-sales.service.js';

/** Shop counter: bills, their invoices and cancellations. */
@ApiTags('Admin · Store')
@AdminOnly()
@Controller('admin/store')
export class StoreSalesController {
  constructor(
    private readonly sales: StoreSalesService,
    private readonly reports: StoreReportsService,
    private readonly invoices: InvoicesService,
  ) {}

  /** Sizes to add to a bill (search by name or SKU; a scanned barcode is an exact SKU). */
  @Get('sellable')
  sellable(@Query() q: SellableQueryDto) {
    return this.sales.sellable(q.search);
  }

  /** Customer by mobile number: `customer` is null when new. */
  @Get('customers/lookup')
  lookup(@Query() q: CustomerLookupQueryDto) {
    return this.sales.lookupCustomer(q.phone);
  }

  @Get('sales')
  list(@Query() q: StoreSalesQueryDto) {
    return this.sales.list(q);
  }

  @Post('sales')
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateStoreSaleDto) {
    return this.sales.create(dto, req.user!.sub);
  }

  @Get('sales/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.sales.get(id);
  }

  @Post('sales/:id/cancel')
  cancel(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelStoreSaleDto) {
    return this.sales.cancel(id, dto.reason, req.user!.sub);
  }

  @Get('sales/:id/invoice')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'The invoice as a PDF file' })
  async invoice(@Param('id', ParseUUIDPipe) id: string) {
    const { filename, pdf } = await this.invoices.storeSaleFile(id);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `attachment; filename="${filename}"`, length: pdf.length });
  }

  /** Shop vs website for a date range (India time): totals, payment split, daily series, best/slow sellers. */
  @Get('reports/summary')
  summary(@Query() q: StoreReportQueryDto) {
    return this.reports.summary(q);
  }
}

/** Stock shared by the shop and the website: list, deliveries, corrections and history. */
@ApiTags('Admin · Stock')
@AdminOnly()
@Controller('admin/stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get()
  list(@Query() q: StockQueryDto) {
    return this.stock.list(q);
  }

  @Get('movements')
  movements(@Query() q: StockMovementsQueryDto) {
    return this.stock.movements(q);
  }

  @Post('receive')
  receive(@Req() req: AuthenticatedRequest, @Body() dto: ReceiveStockDto) {
    return this.stock.receive(dto, req.user!.sub);
  }

  @Post('adjust')
  adjust(@Req() req: AuthenticatedRequest, @Body() dto: AdjustStockDto) {
    return this.stock.adjust(dto, req.user!.sub);
  }
}
