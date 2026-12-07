import { HttpStatus } from "@nestjs/common";
import { AppException } from "../../../common/exceptions/app.exception";

// 카드 고정지출 자동등록 항목 값 정책(거래정책.md 10.2, 데이터구조정의.md 15-2).

/** 자동등록 항목 이름 최대 길이. 물리 스키마(VARCHAR(50))와 같다. 문서에 길이 정의가 없어 계정·카드 이름과 맞췄다(초안 가정). */
export const AUTO_ITEM_NAME_MAX_LENGTH = 50;
/** 메모 최대 길이. 거래 메모(VARCHAR(200))와 같다. */
export const AUTO_ITEM_MEMO_MAX_LENGTH = 200;
/** 금액 최대값. DECIMAL(15,0) 범위. */
export const AUTO_ITEM_AMOUNT_MAX = 999_999_999_999_999;

export const FIXED_EXPENSE_MESSAGES = {
  autoItemMissing: "고정지출 항목을 찾을 수 없습니다.",
  autoItemInvalid: "고정지출 항목 값을 확인해주세요.",
  transactionNotEligible: "가져올 수 없는 거래입니다.",
  transactionSplit: "나눠 등록된 거래는 카테고리를 하나로 정리한 뒤 사용할 수 있습니다.",
  autoItemRemoved: "제거된 고정지출은 변경할 수 없습니다.",
  monthAlreadyRegistered: "이번 달 거래가 이미 등록되어 있습니다.",
  notRegisterable: "등록할 수 없는 고정지출 항목입니다.",
  dateNotMovable: "예정 거래만 날짜를 옮길 수 있습니다."
} as const;

export function autoItemMissingError(): AppException {
  return new AppException(
    "FIXED_001",
    FIXED_EXPENSE_MESSAGES.autoItemMissing,
    HttpStatus.NOT_FOUND
  );
}

export function autoItemInvalidError(): AppException {
  return new AppException(
    "FIXED_002",
    FIXED_EXPENSE_MESSAGES.autoItemInvalid,
    HttpStatus.BAD_REQUEST
  );
}

export function transactionNotEligibleError(): AppException {
  return new AppException(
    "FIXED_003",
    FIXED_EXPENSE_MESSAGES.transactionNotEligible,
    HttpStatus.BAD_REQUEST
  );
}

export function transactionSplitError(): AppException {
  return new AppException(
    "FIXED_004",
    FIXED_EXPENSE_MESSAGES.transactionSplit,
    HttpStatus.BAD_REQUEST
  );
}

export function autoItemRemovedError(): AppException {
  return new AppException("FIXED_009", FIXED_EXPENSE_MESSAGES.autoItemRemoved, HttpStatus.CONFLICT);
}

/** 이번 달 거래가 이미 있는 항목의 등록 요청(중복 클릭·동시 요청 포함). 기존 기록 ID를 details로 돌려준다. */
export function monthAlreadyRegisteredError(details?: Record<string, unknown>): AppException {
  return new AppException(
    "FIXED_005",
    FIXED_EXPENSE_MESSAGES.monthAlreadyRegistered,
    HttpStatus.CONFLICT,
    details
  );
}

/** 일시중지·삭제된 항목의 이번 달 등록 요청. */
export function autoItemNotRegisterableError(): AppException {
  return new AppException(
    "FIXED_006",
    FIXED_EXPENSE_MESSAGES.notRegisterable,
    HttpStatus.BAD_REQUEST
  );
}

/** 예정 거래가 아닌 거래의 날짜 이동 요청. */
export function dateNotMovableError(): AppException {
  return new AppException(
    "FIXED_008",
    FIXED_EXPENSE_MESSAGES.dateNotMovable,
    HttpStatus.BAD_REQUEST
  );
}

/** 이름: 공백 제거 후 1~50자. 위반 시 FIXED_002. */
export function normalizeAutoItemName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > AUTO_ITEM_NAME_MAX_LENGTH) {
    throw autoItemInvalidError();
  }
  return trimmed;
}

/** 메모: 선택 입력. 비어 있으면 null. 최대 길이 초과 시 FIXED_002. */
export function normalizeAutoItemMemo(memo: string | null | undefined): string | null {
  if (memo === null || memo === undefined || memo === "") {
    return null;
  }
  if (memo.length > AUTO_ITEM_MEMO_MAX_LENGTH) {
    throw autoItemInvalidError();
  }
  return memo;
}

/** 금액: 0보다 큰 정수. 위반 시 FIXED_002. */
export function assertAutoItemAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount <= 0 || amount > AUTO_ITEM_AMOUNT_MAX) {
    throw autoItemInvalidError();
  }
}

/** 결제일: 1~31 정수. 위반 시 FIXED_002. */
export function assertPaymentDay(paymentDay: number): void {
  if (!Number.isInteger(paymentDay) || paymentDay < 1 || paymentDay > 31) {
    throw autoItemInvalidError();
  }
}

/** 가져오기에서 이름을 지정하지 않았을 때 쓰는 이름: 거래 메모, 없으면 카테고리명(최대 길이까지). */
export function defaultImportedAutoItemName(memo: string | null, categoryName: string): string {
  const base = memo && memo.trim().length > 0 ? memo.trim() : categoryName.trim();
  return base.slice(0, AUTO_ITEM_NAME_MAX_LENGTH);
}
