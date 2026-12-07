// 카드 고정지출 자동등록 항목의 월·결제일 계산(거래정책.md 10장, 시간대정책.md 6.2).
// 대상 월(target_month)·예정 결제일은 달력 날짜를 UTC 자정으로 저장하므로 날짜 계산도 Date.UTC로 맞춘다.
// 자동등록 엔진(#462 PR2)이 같은 계산을 재사용할 수 있도록 순수 함수로 둔다.

/** 새 방식의 첫 자동등록 대상 월(2027년 1월분, 거래정책.md 10.3). */
export const FIRST_AUTO_REGISTER_MONTH = new Date(Date.UTC(2027, 0, 1));

/** 해당 월 1일(UTC 자정) Date를 "YYYY-MM"으로 바꾼다. */
export function formatTargetMonth(targetMonth: Date): string {
  return targetMonth.toISOString().slice(0, 7);
}

/** 해당 일자(UTC 자정) Date를 "YYYY-MM-DD"로 바꾼다. */
export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD"(사용자 timezone 기준 오늘)가 속한 월의 1일(UTC 자정). 이번 달 대상 월이다. */
export function toMonthStart(date: string): Date {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1));
}

/** 대상 월(해당 월 1일)의 말일(UTC 자정). */
export function toMonthEnd(targetMonth: Date): Date {
  return new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0));
}

/** 대상 월과 자동등록 항목 결제일로 예정 결제일을 계산한다. 그 달에 없는 일자면 말일로 보정한다(예: 31일의 2월). */
export function resolveScheduledDate(targetMonth: Date, paymentDay: number): Date {
  const year = targetMonth.getUTCFullYear();
  const monthIndex = targetMonth.getUTCMonth();
  const lastDay = toMonthEnd(targetMonth).getUTCDate();
  return new Date(Date.UTC(year, monthIndex, Math.min(paymentDay, lastDay)));
}

/**
 * 자동등록 항목의 첫 대상 월: 2027년 1월과 생성 다음 달 중 늦은 달(거래정책.md 10.2, 초안 가정).
 * today는 항목을 만든 날("YYYY-MM-DD", 사용자 timezone 기준 오늘)이다.
 */
export function calcFirstTargetMonth(today: string): Date {
  const nextMonth = toMonthStart(today);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  return nextMonth.getTime() > FIRST_AUTO_REGISTER_MONTH.getTime()
    ? nextMonth
    : new Date(FIRST_AUTO_REGISTER_MONTH);
}
