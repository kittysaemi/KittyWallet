import { HttpStatus } from "@nestjs/common";
import { AppException } from "../../../common/exceptions/app.exception";

/**
 * 카드 결제 나눠 등록(#461) 분할 불가 대상 판별. 서버의 단일 규칙이다.
 *
 * 거래 등록·수정, 할부 재분류, 일시불→할부 전환, 카드 고정지출 관리(#462)가 모두 이 함수 하나를 호출해야 하며
 * 화면의 차단 여부와 무관하게 서버에서 항상 검증한다(양방향 차단). 판별 조건을 이 파일 밖에 복사하지 않는다.
 * (거래API.md "분할 불가 대상 판별", 오류코드정의.md TX_012·TX_013)
 */
export interface SplitEligibilityTarget {
  walletType: "ACCOUNT" | "CARD";
  transactionType: "INCOME" | "EXPENSE";
  /** 계좌이동 짝 거래 연결 ID. 값이 있으면 계좌이동 거래이다. */
  transferGroupId?: string | null;
  /**
   * 할부 회차 거래(installment_id가 있는 개별 회차)에 개별로 항목을 지정하려는 경우 true.
   * 할부는 회차가 아니라 할부 재분류(최초 원금 기준)로 나누므로 회차 개별 지정은 거부한다.
   * 할부 신규 등록·재분류 요청에는 false를 전달한다.
   */
  isInstallmentRound: boolean;
  /** TRANSACTION.auto_registered_yn. 시스템이 자동등록한 거래이다. */
  autoRegisteredYn: boolean;
  /**
   * 카드 고정지출 월별 등록 기록(CARD_FIXED_EXPENSE_OCCURRENCE.transaction_id)에 연결된 거래인지(#462).
   * 자동등록 항목 연결은 이 값으로만 판별하며 fixed_expense_yn·auto_registered_yn으로 추정하지 않는다.
   * 신규 등록 요청처럼 연결될 수 없는 대상에는 false를 전달한다.
   */
  linkedToFixedExpenseAutoItem: boolean;
}

export type SplitEligibilityResult =
  | { eligible: true }
  | { eligible: false; code: "TX_012" | "TX_013"; message: string };

export const SPLIT_NOT_ALLOWED_MESSAGE = "나눠 등록할 수 없는 거래입니다.";
export const SPLIT_FIXED_EXPENSE_MESSAGE = "고정지출로 관리되는 거래는 이 작업을 할 수 없습니다.";

export function evaluateSplitEligibility(target: SplitEligibilityTarget): SplitEligibilityResult {
  // 카드 지출이 아닌 거래(계좌 거래, 수입), 계좌이동 거래 → TX_012
  if (
    target.walletType !== "CARD" ||
    target.transactionType !== "EXPENSE" ||
    Boolean(target.transferGroupId)
  ) {
    return { eligible: false, code: "TX_012", message: SPLIT_NOT_ALLOWED_MESSAGE };
  }

  // 할부 회차 거래에 개별 allocations 지정 → TX_012 (할부는 할부 재분류로 나눈다)
  if (target.isInstallmentRound) {
    return { eligible: false, code: "TX_012", message: SPLIT_NOT_ALLOWED_MESSAGE };
  }

  // 자동등록 항목 연결 거래, auto_registered_yn=true 거래 → TX_013
  if (target.linkedToFixedExpenseAutoItem || target.autoRegisteredYn) {
    return { eligible: false, code: "TX_013", message: SPLIT_FIXED_EXPENSE_MESSAGE };
  }

  return { eligible: true };
}

/** 분할 불가 대상이면 TX_012 또는 TX_013 AppException(400)을 던진다. */
export function assertSplitEligible(target: SplitEligibilityTarget): void {
  const result = evaluateSplitEligibility(target);
  if (!result.eligible) {
    throw new AppException(result.code, result.message, HttpStatus.BAD_REQUEST);
  }
}
