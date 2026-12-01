-- AlterTable
ALTER TABLE "TRANSACTION" ADD COLUMN "auto_registered_yn" BOOLEAN NOT NULL DEFAULT false;

-- 기존 데이터에는 자동 생성 여부가 저장되지 않았으므로, 이번 배포 시점에 이미 고정지출로
-- 선택된 거래만 한 번 자동등록 거래로 이관한다. 이후에는 예약 작업이 만든 거래만 true가 된다.
UPDATE "TRANSACTION"
SET "auto_registered_yn" = true
WHERE "fixed_expense_yn" = true;
