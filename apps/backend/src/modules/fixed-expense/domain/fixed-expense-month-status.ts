import { formatDate } from "./fixed-expense-month";

// 카드 고정지출 이번 달 상태 계산(거래정책.md 10.4, 거래API.md 자동등록 항목 목록).
// 이번 달 상태는 저장하지 않고 이번 달 월별 기록과 연결 거래로 매번 계산한다.

/** 등록됨 / 등록 안 됨 / 등록 예정(항목을 만든 달) 세 값을 둔다. */
export type FixedExpenseMonthStatus = "REGISTERED" | "NOT_REGISTERED" | "SCHEDULED";

export interface MonthStatusOccurrence {
  status: "REGISTERED" | "CANCELLED";
  /** 연결 거래가 있고 삭제되지 않았는지 */
  hasLinkedTransaction: boolean;
}

/**
 * 이번 달 기록이 REGISTERED이고 연결된 거래가 있으면 등록됨이다.
 * 이번 달 거래가 없으면(자동등록 실패, 미등록, 거래 삭제로 CANCELLED 포함) 등록 안 됨이다.
 * 거래일을 다른 달로 옮겨도 기록이 REGISTERED이면 등록됨을 유지한다.
 * 등록됨이 아니고 등록 예정 대상 월(pending_month, 만든 달)이 이번 달이면 등록 예정이다(만든 달에는 새 거래를 만들지 않는다).
 * 둘 다 아니면 등록 안 됨이다. 조회 시점에 계산하며 저장하지 않는다.
 *
 * @param pendingMonth 등록 예정 대상 월(만든 달의 1일). 가져오기·직접 추가 공통
 * @param targetMonth 이번 달(해당 월 1일, 사용자 timezone 기준)
 */
export function calcMonthStatus(
  occurrence: MonthStatusOccurrence | null,
  pendingMonth: Date | null = null,
  targetMonth: Date | null = null
): FixedExpenseMonthStatus {
  if (occurrence?.status === "REGISTERED" && occurrence.hasLinkedTransaction) {
    return "REGISTERED";
  }
  if (pendingMonth && targetMonth && pendingMonth.getTime() === targetMonth.getTime()) {
    return "SCHEDULED";
  }
  return "NOT_REGISTERED";
}

/** 거래일이 사용자 timezone 기준 오늘 이후(오늘 제외)이면 예정 거래다(시간대정책.md 6.2). */
export function isScheduledTransactionDate(transactionDate: Date, today: string): boolean {
  return formatDate(transactionDate) > today;
}
