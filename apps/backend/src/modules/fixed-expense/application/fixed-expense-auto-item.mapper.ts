import { formatDate, formatTargetMonth } from "../domain/fixed-expense-month";
import { FixedExpenseMonthStatus } from "../domain/fixed-expense-month-status";
import { FixedExpenseAutoItemWithRefs } from "../infrastructure/fixed-expense-auto-item.repository";

// 자동등록 항목 객체(거래API.md 카드 고정지출 관리 API > 자동등록 항목 객체).
export interface FixedExpenseAutoItemObject {
  auto_item_id: number;
  name: string;
  card_id: number;
  card_name: string;
  category_id: number;
  category_name: string;
  amount: number;
  payment_day: number;
  memo: string | null;
  status: "ACTIVE" | "PAUSED" | "REMOVED";
  first_target_month: string;
  source_transaction_id: number | null;
  /** 이번 달 거래 내역에서 등록 예정 대상 월(YYYY-MM). 직접 추가한 항목은 null. */
  pending_month: string | null;
  created_at: string;
  updated_at: string;
}

export function toAutoItem(autoItem: FixedExpenseAutoItemWithRefs): FixedExpenseAutoItemObject {
  return {
    auto_item_id: Number(autoItem.autoItemId),
    name: autoItem.name,
    card_id: Number(autoItem.cardId),
    card_name: autoItem.card.cardName,
    category_id: Number(autoItem.categoryId),
    category_name: autoItem.category.categoryName,
    amount: autoItem.amount.toNumber(),
    payment_day: autoItem.paymentDay,
    memo: autoItem.memo,
    status: autoItem.status,
    first_target_month: formatTargetMonth(autoItem.firstTargetMonth),
    source_transaction_id:
      autoItem.sourceTransactionId === null ? null : Number(autoItem.sourceTransactionId),
    pending_month:
      autoItem.pendingMonth === null ? null : formatTargetMonth(autoItem.pendingMonth),
    created_at: autoItem.createdAt.toISOString(),
    updated_at: autoItem.updatedAt.toISOString()
  };
}

// 자동등록 항목 목록 항목 = 자동등록 항목 객체 + 이번 달 필드(거래API.md 자동등록 항목 목록).
export interface FixedExpenseAutoItemListItemObject extends FixedExpenseAutoItemObject {
  month_status: FixedExpenseMonthStatus;
  scheduled_date: string;
  occurrence_id: number | null;
  origin: "SCHEDULER" | "MANUAL" | null;
  transaction_id: number | null;
  transaction_date: string | null;
  auto_registered_yn: boolean;
  is_scheduled: boolean;
}

export interface MonthFields {
  month_status: FixedExpenseMonthStatus;
  scheduled_date: Date;
  occurrence: {
    occurrenceId: bigint;
    origin: "SCHEDULER" | "MANUAL";
    transaction: { transactionId: bigint; transactionDate: Date; autoRegisteredYn: boolean };
  } | null;
  is_scheduled: boolean;
}

export function toAutoItemListItem(
  autoItem: FixedExpenseAutoItemWithRefs,
  month: MonthFields
): FixedExpenseAutoItemListItemObject {
  const occurrence = month.occurrence;
  return {
    ...toAutoItem(autoItem),
    month_status: month.month_status,
    scheduled_date: formatDate(month.scheduled_date),
    occurrence_id: occurrence ? Number(occurrence.occurrenceId) : null,
    origin: occurrence ? occurrence.origin : null,
    transaction_id: occurrence ? Number(occurrence.transaction.transactionId) : null,
    transaction_date: occurrence ? formatDate(occurrence.transaction.transactionDate) : null,
    auto_registered_yn: occurrence ? occurrence.transaction.autoRegisteredYn : false,
    is_scheduled: month.is_scheduled
  };
}
