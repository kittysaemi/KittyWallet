-- 나눈 결제 표시 이름(#461). nullable additive 마이그레이션이며 기존 행은 null(표시 이름 없음)로 유지된다.
-- 표시 이름이 없는 기존 나눔 데이터는 화면이 대표 카테고리명만 표시한다.

-- AlterTable
ALTER TABLE "TRANSACTION" ADD COLUMN "split_display_name" VARCHAR(60);

-- AlterTable
ALTER TABLE "CARD_INSTALLMENT" ADD COLUMN "split_display_name" VARCHAR(60);
