import { HttpStatus } from "@nestjs/common";
import { AppException } from "../../../common/exceptions/app.exception";
import {
  SplitEligibilityTarget,
  assertSplitEligible,
  evaluateSplitEligibility
} from "./split-eligibility.policy";

const eligibleTarget: SplitEligibilityTarget = {
  walletType: "CARD",
  transactionType: "EXPENSE",
  transferGroupId: null,
  isInstallmentRound: false,
  autoRegisteredYn: false,
  linkedToFixedExpenseAutoItem: false
};

describe("분할 불가 대상 판별 (#461)", () => {
  it("직접 입력한 카드 일시불 지출은 나눠 등록할 수 있다", () => {
    expect(evaluateSplitEligibility(eligibleTarget)).toEqual({ eligible: true });
  });

  it.each([
    ["계좌 지출", { walletType: "ACCOUNT" as const }],
    ["계좌 수입", { walletType: "ACCOUNT" as const, transactionType: "INCOME" as const }],
    ["수입", { transactionType: "INCOME" as const }],
    ["계좌이동 거래", { walletType: "ACCOUNT" as const, transferGroupId: "tg-1" }],
    ["할부 회차 개별 지정", { isInstallmentRound: true }]
  ])("%s는 TX_012로 거부한다", (_name, override) => {
    expect(evaluateSplitEligibility({ ...eligibleTarget, ...override })).toMatchObject({
      eligible: false,
      code: "TX_012"
    });
  });

  it.each([
    ["자동등록 항목 연결 거래", { linkedToFixedExpenseAutoItem: true }],
    ["자동등록 거래", { autoRegisteredYn: true }]
  ])("%s는 TX_013으로 거부한다", (_name, override) => {
    expect(evaluateSplitEligibility({ ...eligibleTarget, ...override })).toMatchObject({
      eligible: false,
      code: "TX_013"
    });
  });

  it("카드 지출이 아닌 자동등록 거래는 지갑·유형 조건(TX_012)을 먼저 적용한다", () => {
    expect(
      evaluateSplitEligibility({ ...eligibleTarget, walletType: "ACCOUNT", autoRegisteredYn: true })
    ).toMatchObject({ code: "TX_012" });
  });

  it("assertSplitEligible은 분할 불가 대상이면 400 AppException을 던지고 가능하면 아무것도 하지 않는다", () => {
    expect(() => assertSplitEligible(eligibleTarget)).not.toThrow();

    let thrown: unknown;
    try {
      assertSplitEligible({ ...eligibleTarget, autoRegisteredYn: true });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AppException);
    expect(thrown).toMatchObject({ code: "TX_013", statusCode: HttpStatus.BAD_REQUEST });
  });
});
