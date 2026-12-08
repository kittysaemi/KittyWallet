import { HttpStatus } from "@nestjs/common";
import { AppException } from "../../../common/exceptions/app.exception";

/**
 * 카드 결제 나눠 등록의 카테고리 직접 입력(#461) 규칙. (카테고리정책.md 9, 거래API.md)
 * 결제 저장과 같은 트랜잭션에서 카테고리를 만들기 때문에, 저장 전에는 임시 ID(음수)로 항목을 가리킨다.
 */

/** 직접 입력 카테고리명 최대 길이(카테고리 등록 API와 같은 제한) */
export const MAX_TYPED_CATEGORY_NAME_LENGTH = 15;

/** 직접 입력으로 만드는 카테고리의 기본 아이콘(점 세 개) */
export const TYPED_CATEGORY_ICON_PROVIDER_KEY = "ellipsis";

/** 저장 트랜잭션 안에서 만들 카테고리 목록 */
export interface NewCategoryPlan {
  userId: bigint;
  iconId: bigint;
  entries: Array<{ tempId: bigint; name: string }>;
}

/** 앞뒤 공백을 제거한 1~15자 이름. 위반하면 errorCode(항목은 TX_011, 단일 필드는 VALIDATION_001)이다. */
export function normalizeTypedCategoryName(
  raw: unknown,
  errorCode: "TX_011" | "VALIDATION_001"
): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed.length === 0 || trimmed.length > MAX_TYPED_CATEGORY_NAME_LENGTH) {
    throw new AppException(
      errorCode,
      `카테고리명은 1자 이상 ${MAX_TYPED_CATEGORY_NAME_LENGTH}자 이하여야 합니다.`,
      HttpStatus.BAD_REQUEST
    );
  }
  return trimmed;
}

export function hiddenCategoryNameError(name: string): AppException {
  return new AppException(
    "CATEGORY_004",
    `'${name}' 카테고리는 숨김 상태입니다. 카테고리 관리에서 표시를 켠 뒤 선택해 주세요.`,
    HttpStatus.CONFLICT
  );
}
