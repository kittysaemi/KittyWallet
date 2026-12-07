-- AlterTable
-- 등록 예정 대상 월(자동등록 항목을 만든 달의 1일). 가져오기·직접 추가 공통이며 그 달 목록 행을 "등록 예정"으로 표시한다(거래정책.md 10.4).
ALTER TABLE "CARD_FIXED_EXPENSE_AUTO_ITEM" RENAME COLUMN "imported_month" TO "pending_month";

-- DataMigration (1회 이관, 거래정책.md 10.9)
-- 2026년 11월 고정지출 카드 일시불 거래 1건당 자동등록 항목 1건을 만든다. 새 거래·월별 기록은 만들지 않는다.
-- 항목은 모두 ACTIVE다. 자동화 스위치(fixed_expense_auto_enabled)를 끈 계정은 예약 작업의 계정 게이트가 등록을 막는다.
-- 같은 원본 거래(source_transaction_id)의 항목이 있으면(제거된 항목 포함) 만들지 않아 재실행해도 안전하다.
-- 나눠 등록(#461) 컬럼은 없을 수도 있으므로 행을 jsonb로 읽어 있을 때만 제외한다.
INSERT INTO "CARD_FIXED_EXPENSE_AUTO_ITEM" (
    "user_id", "card_id", "category_id", "name", "amount", "payment_day", "memo",
    "status", "first_target_month", "source_transaction_id", "pending_month", "created_at", "updated_at"
)
SELECT
    t."user_id",
    t."wallet_id",
    t."category_id",
    left(coalesce(nullif(btrim(t."memo", E' \t\r\n'), ''), btrim(cat."category_name", E' \t\r\n')), 50),
    t."amount",
    extract(day FROM t."transaction_date")::int,
    nullif(t."memo", ''),
    'ACTIVE'::"FixedExpenseAutoItemStatus",
    DATE '2027-01-01',
    t."transaction_id",
    DATE '2026-12-01',
    (now() AT TIME ZONE 'UTC'),
    (now() AT TIME ZONE 'UTC')
FROM "TRANSACTION" t
JOIN "CARD" c ON c."card_id" = t."wallet_id" AND c."user_id" = t."user_id"
JOIN "CATEGORY" cat ON cat."category_id" = t."category_id"
WHERE t."transaction_date" BETWEEN DATE '2026-11-01' AND DATE '2026-11-30'
  AND t."fixed_expense_yn" = true
  AND t."deleted_yn" = false
  AND t."wallet_type" = 'CARD'
  AND t."transaction_type" = 'EXPENSE'
  AND t."installment_id" IS NULL
  AND t."amount" > 0
  AND c."deleted_yn" = false
  AND c."use_yn" = true
  AND coalesce(to_jsonb(t) ->> 'category_split_yn', 'false') <> 'true'
  AND NOT EXISTS (
      SELECT 1 FROM "CARD_FIXED_EXPENSE_AUTO_ITEM" a WHERE a."source_transaction_id" = t."transaction_id"
  )
ORDER BY t."user_id", t."transaction_date", t."transaction_id";
