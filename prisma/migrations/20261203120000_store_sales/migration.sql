-- CreateEnum
CREATE TYPE "StorePaymentMethod" AS ENUM ('CASH', 'UPI', 'CARD');

-- CreateEnum
CREATE TYPE "StoreSaleStatus" AS ENUM ('COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockReason" AS ENUM ('OPENING', 'RECEIVED', 'ADJUSTMENT', 'MANUAL_EDIT', 'ONLINE_SALE', 'ONLINE_CANCEL', 'ONLINE_RETURN', 'STORE_SALE', 'STORE_CANCEL');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StoreSale" (
    "id" UUID NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "customerId" UUID,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "status" "StoreSaleStatus" NOT NULL DEFAULT 'COMPLETED',
    "subtotal" INTEGER NOT NULL,
    "discountTotal" INTEGER NOT NULL DEFAULT 0,
    "grandTotal" INTEGER NOT NULL,
    "note" VARCHAR(500),
    "enteredById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreSaleItem" (
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "productId" UUID,
    "variantId" UUID,
    "name" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "image" TEXT,
    "listPrice" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "hsnCode" TEXT,
    "gstRate" INTEGER NOT NULL,

    CONSTRAINT "StoreSaleItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreSalePayment" (
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "method" "StorePaymentMethod" NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference" VARCHAR(80),

    CONSTRAINT "StoreSalePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "variantId" UUID,
    "sku" TEXT NOT NULL,
    "change" INTEGER NOT NULL,
    "stockAfter" INTEGER NOT NULL,
    "reason" "StockReason" NOT NULL,
    "note" VARCHAR(300),
    "orderId" UUID,
    "storeSaleId" UUID,
    "actorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoreSale_invoiceNumber_key" ON "StoreSale"("invoiceNumber");

-- CreateIndex
CREATE INDEX "StoreSale_createdAt_idx" ON "StoreSale"("createdAt");

-- CreateIndex
CREATE INDEX "StoreSale_status_createdAt_idx" ON "StoreSale"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StoreSale_customerId_createdAt_idx" ON "StoreSale"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "StoreSaleItem_saleId_idx" ON "StoreSaleItem"("saleId");

-- CreateIndex
CREATE INDEX "StoreSaleItem_productId_idx" ON "StoreSaleItem"("productId");

-- CreateIndex
CREATE INDEX "StoreSalePayment_saleId_idx" ON "StoreSalePayment"("saleId");

-- CreateIndex
CREATE INDEX "StockMovement_variantId_createdAt_idx" ON "StockMovement"("variantId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_createdAt_idx" ON "StockMovement"("createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_reason_createdAt_idx" ON "StockMovement"("reason", "createdAt");

-- AddForeignKey
ALTER TABLE "StoreSale" ADD CONSTRAINT "StoreSale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSale" ADD CONSTRAINT "StoreSale_enteredById_fkey" FOREIGN KEY ("enteredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSaleItem" ADD CONSTRAINT "StoreSaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "StoreSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSaleItem" ADD CONSTRAINT "StoreSaleItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSaleItem" ADD CONSTRAINT "StoreSaleItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSalePayment" ADD CONSTRAINT "StoreSalePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "StoreSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_storeSaleId_fkey" FOREIGN KEY ("storeSaleId") REFERENCES "StoreSale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

