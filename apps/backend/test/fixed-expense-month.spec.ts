import {
  calcFirstTargetMonth,
  formatDate,
  formatTargetMonth,
  FIRST_AUTO_REGISTER_MONTH,
  resolveScheduledDate,
  toMonthEnd,
  toMonthStart
} from "../src/modules/fixed-expense/domain/fixed-expense-month";
import {
  calcMonthStatus,
  isScheduledTransactionDate
} from "../src/modules/fixed-expense/domain/fixed-expense-month-status";
import {
  assertPaymentDay,
  assertAutoItemAmount,
  defaultImportedAutoItemName,
  normalizeAutoItemMemo,
  normalizeAutoItemName
} from "../src/modules/fixed-expense/domain/fixed-expense-auto-item-policy";
import type { AppException } from "../src/common/exceptions/app.exception";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("fixed-expense-month", () => {
  it("대상 월 표기와 이번 달 범위를 계산한다", () => {
    expect(formatTargetMonth(d("2027-02-01"))).toBe("2027-02");
    expect(toMonthStart("2026-12-20")).toEqual(d("2026-12-01"));
    expect(toMonthEnd(d("2026-12-01"))).toEqual(d("2026-12-31"));
    expect(toMonthEnd(d("2028-02-01"))).toEqual(d("2028-02-29"));
    expect(FIRST_AUTO_REGISTER_MONTH).toEqual(d("2027-01-01"));
  });

  describe("resolveScheduledDate", () => {
    it("결제일을 그 달의 거래일로 쓴다", () => {
      expect(formatDate(resolveScheduledDate(d("2027-01-01"), 20))).toBe("2027-01-20");
    });

    it("그 달에 없는 일자는 말일로 보정하고 다음 달에는 결제일을 다시 적용한다", () => {
      expect(formatDate(resolveScheduledDate(d("2027-02-01"), 31))).toBe("2027-02-28");
      expect(formatDate(resolveScheduledDate(d("2028-02-01"), 31))).toBe("2028-02-29");
      expect(formatDate(resolveScheduledDate(d("2027-04-01"), 31))).toBe("2027-04-30");
      expect(formatDate(resolveScheduledDate(d("2027-03-01"), 31))).toBe("2027-03-31");
    });
  });

  describe("calcFirstTargetMonth", () => {
    it("2027년 1월 이전에 만들면 첫 대상 월은 2027년 1월이다", () => {
      expect(formatTargetMonth(calcFirstTargetMonth("2026-12-06"))).toBe("2027-01");
      expect(formatTargetMonth(calcFirstTargetMonth("2026-12-31"))).toBe("2027-01");
      expect(formatTargetMonth(calcFirstTargetMonth("2026-05-01"))).toBe("2027-01");
    });

    it("2027년 1월 이후에는 생성 다음 달이다", () => {
      expect(formatTargetMonth(calcFirstTargetMonth("2027-01-01"))).toBe("2027-02");
      expect(formatTargetMonth(calcFirstTargetMonth("2027-03-15"))).toBe("2027-04");
      expect(formatTargetMonth(calcFirstTargetMonth("2027-12-31"))).toBe("2028-01");
    });
  });

  it("거래일이 오늘 이후(오늘 제외)이면 예정 거래다", () => {
    expect(isScheduledTransactionDate(d("2027-01-20"), "2027-01-19")).toBe(true);
    expect(isScheduledTransactionDate(d("2027-01-20"), "2027-01-20")).toBe(false);
    expect(isScheduledTransactionDate(d("2027-01-20"), "2027-01-21")).toBe(false);
  });
});

describe("calcMonthStatus", () => {
  it("이번 달 기록이 REGISTERED이고 연결 거래가 있으면 등록됨이다", () => {
    expect(calcMonthStatus({ status: "REGISTERED", hasLinkedTransaction: true })).toBe(
      "REGISTERED"
    );
  });

  it("기록이 없으면 등록 안 됨이다(자동등록 실패·미등록)", () => {
    expect(calcMonthStatus(null)).toBe("NOT_REGISTERED");
  });

  it("취소된 기록은 등록 안 됨이다", () => {
    expect(calcMonthStatus({ status: "CANCELLED", hasLinkedTransaction: false })).toBe(
      "NOT_REGISTERED"
    );
    expect(calcMonthStatus({ status: "CANCELLED", hasLinkedTransaction: true })).toBe(
      "NOT_REGISTERED"
    );
  });

  it("등록됨이 아니고 가져온 달이 이번 달이면 등록 예정이다", () => {
    const month = d("2026-12-01");
    expect(calcMonthStatus(null, d("2026-12-01"), month)).toBe("SCHEDULED");
    expect(calcMonthStatus({ status: "CANCELLED", hasLinkedTransaction: false }, d("2026-12-01"), month)).toBe(
      "SCHEDULED"
    );
  });

  it("이번 달 기록이 등록됨이면 가져온 달이어도 등록됨이다", () => {
    const month = d("2026-12-01");
    expect(
      calcMonthStatus({ status: "REGISTERED", hasLinkedTransaction: true }, d("2026-12-01"), month)
    ).toBe("REGISTERED");
  });

  it("가져온 달이 이번 달이 아니거나 직접 추가(null)면 등록 안 됨이다", () => {
    const month = d("2026-12-01");
    expect(calcMonthStatus(null, d("2026-11-01"), month)).toBe("NOT_REGISTERED");
    expect(calcMonthStatus(null, null, month)).toBe("NOT_REGISTERED");
  });

  it("연결 거래가 삭제되었거나 없으면 등록 안 됨이다", () => {
    expect(calcMonthStatus({ status: "REGISTERED", hasLinkedTransaction: false })).toBe(
      "NOT_REGISTERED"
    );
  });
});

describe("fixed-expense-auto-item-policy", () => {
  const code = (fn: () => unknown): string => {
    try {
      fn();
    } catch (error) {
      return (error as AppException).code;
    }
    return "NO_ERROR";
  };

  it("이름은 공백을 제거하고 1~50자만 허용한다", () => {
    expect(normalizeAutoItemName("  스트리밍  ")).toBe("스트리밍");
    expect(code(() => normalizeAutoItemName("   "))).toBe("FIXED_002");
    expect(code(() => normalizeAutoItemName("가".repeat(51)))).toBe("FIXED_002");
    expect(normalizeAutoItemName("가".repeat(50))).toHaveLength(50);
  });

  it("금액은 0보다 큰 정수만 허용한다", () => {
    expect(code(() => assertAutoItemAmount(17000))).toBe("NO_ERROR");
    expect(code(() => assertAutoItemAmount(0))).toBe("FIXED_002");
    expect(code(() => assertAutoItemAmount(-1))).toBe("FIXED_002");
    expect(code(() => assertAutoItemAmount(10.5))).toBe("FIXED_002");
  });

  it("결제일은 1~31만 허용한다", () => {
    expect(code(() => assertPaymentDay(1))).toBe("NO_ERROR");
    expect(code(() => assertPaymentDay(31))).toBe("NO_ERROR");
    expect(code(() => assertPaymentDay(0))).toBe("FIXED_002");
    expect(code(() => assertPaymentDay(32))).toBe("FIXED_002");
  });

  it("메모는 비어 있으면 null이고 200자를 넘으면 거부한다", () => {
    expect(normalizeAutoItemMemo(undefined)).toBeNull();
    expect(normalizeAutoItemMemo(null)).toBeNull();
    expect(normalizeAutoItemMemo("")).toBeNull();
    expect(normalizeAutoItemMemo("월 구독")).toBe("월 구독");
    expect(code(() => normalizeAutoItemMemo("가".repeat(201)))).toBe("FIXED_002");
  });

  it("가져오기 기본 이름은 거래 메모, 없으면 카테고리명이다", () => {
    expect(defaultImportedAutoItemName("tving", "구독")).toBe("tving");
    expect(defaultImportedAutoItemName(null, "구독")).toBe("구독");
    expect(defaultImportedAutoItemName("  ", "구독")).toBe("구독");
    expect(defaultImportedAutoItemName("가".repeat(80), "구독")).toHaveLength(50);
  });
});
