-- 카드 결제 나눠 등록(#461) 기반 스키마. 기존 데이터를 변경하지 않는 additive 마이그레이션이다.
-- 기존 TRANSACTION / CARD_INSTALLMENT 행은 category_split_yn = false(나누지 않음)로 유지된다.

-- AlterTable
ALTER TABLE "TRANSACTION" ADD COLUMN "category_split_yn" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "CARD_INSTALLMENT" ADD COLUMN "category_split_yn" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TRANSACTION_ITEM" (
    "transaction_item_id" BIGSERIAL NOT NULL,
    "transaction_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "category_id" BIGINT NOT NULL,
    "amount" DECIMAL(15,0) NOT NULL,
    "item_name" VARCHAR(60),
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TRANSACTION_ITEM_pkey" PRIMARY KEY ("transaction_item_id"),
    -- 항목 금액은 0보다 큰 원화 정수(DECIMAL(15,0)이 소수를 허용하지 않는다)
    CONSTRAINT "TRANSACTION_ITEM_amount_positive_check" CHECK ("amount" > 0)
);

-- CreateTable
CREATE TABLE "CARD_INSTALLMENT_ITEM" (
    "installment_item_id" BIGSERIAL NOT NULL,
    "installment_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "category_id" BIGINT NOT NULL,
    "amount" DECIMAL(15,0) NOT NULL,
    "item_name" VARCHAR(60),
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CARD_INSTALLMENT_ITEM_pkey" PRIMARY KEY ("installment_item_id"),
    CONSTRAINT "CARD_INSTALLMENT_ITEM_amount_positive_check" CHECK ("amount" > 0)
);

-- CreateIndex
CREATE INDEX "TRANSACTION_ITEM_user_id_idx" ON "TRANSACTION_ITEM"("user_id");

-- CreateIndex
CREATE INDEX "TRANSACTION_ITEM_category_id_idx" ON "TRANSACTION_ITEM"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "TRANSACTION_ITEM_transaction_id_sort_order_key" ON "TRANSACTION_ITEM"("transaction_id", "sort_order");

-- CreateIndex
CREATE INDEX "CARD_INSTALLMENT_ITEM_user_id_idx" ON "CARD_INSTALLMENT_ITEM"("user_id");

-- CreateIndex
CREATE INDEX "CARD_INSTALLMENT_ITEM_category_id_idx" ON "CARD_INSTALLMENT_ITEM"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "CARD_INSTALLMENT_ITEM_installment_id_sort_order_key" ON "CARD_INSTALLMENT_ITEM"("installment_id", "sort_order");

-- AddForeignKey
ALTER TABLE "TRANSACTION_ITEM" ADD CONSTRAINT "TRANSACTION_ITEM_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "TRANSACTION"("transaction_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TRANSACTION_ITEM" ADD CONSTRAINT "TRANSACTION_ITEM_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "USER"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TRANSACTION_ITEM" ADD CONSTRAINT "TRANSACTION_ITEM_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "CATEGORY"("category_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CARD_INSTALLMENT_ITEM" ADD CONSTRAINT "CARD_INSTALLMENT_ITEM_installment_id_fkey" FOREIGN KEY ("installment_id") REFERENCES "CARD_INSTALLMENT"("installment_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CARD_INSTALLMENT_ITEM" ADD CONSTRAINT "CARD_INSTALLMENT_ITEM_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "USER"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CARD_INSTALLMENT_ITEM" ADD CONSTRAINT "CARD_INSTALLMENT_ITEM_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "CATEGORY"("category_id") ON DELETE RESTRICT ON UPDATE CASCADE;
