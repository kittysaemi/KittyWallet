-- AlterTable
-- 이번 달 거래 내역에서 가져온 항목의 가져온 대상 월(해당 월 1일). 가져오기로 만든 항목만 값을 가지며 직접 추가는 NULL.
-- 그 달 목록 행을 "등록 예정"으로 표시하는 데만 쓴다(거래정책.md 10.2/10.4).
ALTER TABLE "CARD_FIXED_EXPENSE_AUTO_ITEM" ADD COLUMN "imported_month" DATE;
