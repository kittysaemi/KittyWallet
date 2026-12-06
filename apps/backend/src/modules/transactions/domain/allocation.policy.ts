import { HttpStatus } from "@nestjs/common";
import { AppException } from "../../../common/exceptions/app.exception";

/**
 * 카드 결제 나눠 등록(#461) 항목 입력 규칙. 거래 등록·수정, 할부 재분류가 모두 이 규칙을 쓴다.
 * (거래정책.md 8.5.2, 거래API.md "allocations 항목 정의", 오류코드정의.md TX_010·TX_011)
 */
export interface AllocationInput {
  categoryId: bigint;
  /** 양의 원화 정수 */
  amount: number;
  /** 품목명(선택). 입력하지 않았거나 공백뿐이면 null */
  itemName: string | null;
}

/** 품목명 최대 길이. 초과하면 TX_011 (거래정책.md 8.5.2) */
export const MAX_ITEM_NAME_LENGTH = 60;

/**
 * 한 결제에 둘 수 있는 항목 수 상한. 문서에 수치가 없어 과도한 요청을 막기 위해 둔 값이다(구현 시 정한 값).
 * 초과하면 TX_011이다.
 */
export const MAX_ALLOCATION_COUNT = 50;

function invalidItem(message: string): AppException {
  return new AppException("TX_011", message, HttpStatus.BAD_REQUEST);
}

/**
 * 요청의 allocations 원본 값을 검증하고 정규화한다. 배열 순서가 표시 순서(sort_order)가 된다.
 * 금액 0 이하·정수 아님·카테고리 ID 오류·품목명 60자 초과·빈 배열·항목 수 초과는 TX_011이다.
 */
export function normalizeAllocations(raw: unknown): AllocationInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw invalidItem("나눠 등록 항목을 1개 이상 입력해주세요.");
  }
  if (raw.length > MAX_ALLOCATION_COUNT) {
    throw invalidItem(`나눠 등록 항목은 최대 ${MAX_ALLOCATION_COUNT}개까지 입력할 수 있습니다.`);
  }

  return raw.map((entry) => {
    if (entry === null || typeof entry !== "object") {
      throw invalidItem("나눠 등록 항목 형식이 올바르지 않습니다.");
    }
    const { category_id: categoryId, amount, item_name: itemName } = entry as Record<
      string,
      unknown
    >;

    if (typeof categoryId !== "number" || !Number.isSafeInteger(categoryId) || categoryId < 1) {
      throw invalidItem("항목의 카테고리를 선택해주세요.");
    }
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1) {
      throw invalidItem("항목 금액은 1원 이상의 정수여야 합니다.");
    }
    let normalizedName: string | null = null;
    if (itemName !== undefined && itemName !== null) {
      if (typeof itemName !== "string") {
        throw invalidItem("품목명 형식이 올바르지 않습니다.");
      }
      const trimmed = itemName.trim();
      if (trimmed.length > MAX_ITEM_NAME_LENGTH) {
        throw invalidItem(`품목명은 ${MAX_ITEM_NAME_LENGTH}자 이하여야 합니다.`);
      }
      normalizedName = trimmed.length > 0 ? trimmed : null;
    }

    return { categoryId: BigInt(categoryId), amount, itemName: normalizedName };
  });
}

/** 표시 이름 최대 길이. 초과하면 TX_011 (거래정책.md 8.5.2) */
export const MAX_SPLIT_DISPLAY_NAME_LENGTH = 60;

/**
 * 나눈 결제의 표시 이름(split_display_name)을 검증·정규화한다. 앞뒤 공백을 제거하고 빈 값이면 null이다.
 * 문자열이 아니거나 60자를 넘으면 TX_011이다. 표시용 값이며 통계·대표 카테고리에 영향이 없다.
 */
export function normalizeSplitDisplayName(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw invalidItem("표시 이름 형식이 올바르지 않습니다.");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_SPLIT_DISPLAY_NAME_LENGTH) {
    throw invalidItem(`표시 이름은 ${MAX_SPLIT_DISPLAY_NAME_LENGTH}자 이하여야 합니다.`);
  }
  return trimmed.length > 0 ? trimmed : null;
}

/** 일시불은 결제 총액, 할부는 최초 원금과 항목 합계가 정확히 같아야 한다. 다르면 TX_010이다. */
export function assertAllocationSum(items: AllocationInput[], total: number): void {
  const sum = items.reduce((acc, item) => acc + item.amount, 0);
  if (sum !== total) {
    throw new AppException(
      "TX_010",
      "나눠 등록 항목의 합계가 결제 금액과 같아야 합니다.",
      HttpStatus.BAD_REQUEST
    );
  }
}

/**
 * 나눈 결제의 상위 category_id에 저장할 대표 카테고리. 금액이 가장 큰 항목이며 동률이면 앞선 행이다.
 * 기존 클라이언트의 단일 카테고리 동작을 보존하기 위한 값이다(거래API.md).
 */
export function pickRepresentativeCategoryId(items: AllocationInput[]): bigint {
  let representative = items[0];
  for (const item of items) {
    if (item.amount > representative.amount) {
      representative = item;
    }
  }
  return representative.categoryId;
}
