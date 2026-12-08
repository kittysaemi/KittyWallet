import type { AllocationInput, TransactionAllocation } from "../model/transaction.types";

/**
 * 카드 결제 나눠 등록(#461) 항목 입력 계산. 화면정의.md "카드 결제 나눠 등록", 거래정책.md 8.5.2 기준이다.
 * 항목 편집 창의 입력 행(SplitDraftRow)과 확정된 항목(SplitItem)을 구분한다.
 */

/** 직접 입력 카테고리명 최대 길이(카테고리정책 9). */
export const MAX_TYPED_CATEGORY_NAME_LENGTH = 15;

/** 품목명 최대 길이(거래정책 8.5.2). 서버는 초과 시 TX_011이다. */
export const MAX_SPLIT_ITEM_NAME_LENGTH = 60;

/** 항목 편집 창에서 입력 중인 행. 금액은 천 단위 쉼표가 있는 문자열이다. */
export interface SplitDraftRow {
  key: string;
  /** 0이면 카테고리를 아직 고르지 않은 상태 */
  categoryId: number;
  /** 값이 있으면(빈 문자열 포함) `직접 입력`을 고른 행이다. */
  newName?: string;
  amountStr: string;
  itemName: string;
}

/** 확인으로 확정된 항목. 배열 순서가 항목 표시 순서이다. */
export interface SplitItem {
  /** 직접 입력 항목은 0이다. */
  categoryId: number;
  /** 직접 입력한 카테고리명. 저장할 때 카테고리가 만들어진다. */
  newName?: string;
  amount: number;
  itemName: string;
}

export function parseSplitAmount(value: string): number {
  const digits = value.replace(/[^0-9]/g, "");
  return digits ? parseInt(digits, 10) : 0;
}

export function formatSplitAmount(value: number): string {
  return value > 0 ? value.toLocaleString("ko-KR") : "";
}

export function sumDraftRows(rows: SplitDraftRow[]): number {
  return rows.reduce((sum, row) => sum + parseSplitAmount(row.amountStr), 0);
}

export function sumItems(items: SplitItem[]): number {
  return items.reduce((sum, item) => sum + item.amount, 0);
}

export interface SplitRowsStatus {
  sum: number;
  /** 총액 - 합계. 양수는 남은 금액, 음수는 초과 금액이다. */
  remaining: number;
  /** 카테고리 선택·금액 1원 이상·합계 일치가 모두 충족되어 확인할 수 있는 상태 */
  canConfirm: boolean;
}

export function evaluateDraftRows(rows: SplitDraftRow[], total: number): SplitRowsStatus {
  const sum = sumDraftRows(rows);
  const remaining = total - sum;
  const everyRowFilled = rows.every(
    (row) =>
      (row.newName === undefined ? row.categoryId > 0 : row.newName.trim().length > 0) &&
      parseSplitAmount(row.amountStr) >= 1
  );
  return {
    sum,
    remaining,
    canConfirm: rows.length >= 1 && everyRowFilled && remaining === 0 && total > 0
  };
}

export function draftRowsToItems(rows: SplitDraftRow[]): SplitItem[] {
  return rows.map((row) => ({
    ...(row.newName === undefined
      ? { categoryId: row.categoryId }
      : { categoryId: 0, newName: row.newName.trim() }),
    amount: parseSplitAmount(row.amountStr),
    itemName: row.itemName.trim()
  }));
}

let draftKeySeq = 0;
export function nextDraftKey(): string {
  draftKeySeq += 1;
  return `split-row-${draftKeySeq}`;
}

export function itemsToDraftRows(items: SplitItem[]): SplitDraftRow[] {
  return items.map((item) => ({
    key: nextDraftKey(),
    categoryId: item.categoryId,
    ...(item.newName === undefined ? {} : { newName: item.newName }),
    amountStr: formatSplitAmount(item.amount),
    itemName: item.itemName
  }));
}

/**
 * 대표 항목: 금액이 가장 큰 항목이며 동률이면 앞선 행이다. 서버가 상위 category_id에 저장하는 값과 같은 규칙이다
 * (거래API.md).
 */
export function pickRepresentativeItem(items: SplitItem[]): SplitItem {
  return items.reduce((best, item) => (item.amount > best.amount ? item : best), items[0]);
}

/** 표시 이름 최대 길이(거래정책 8.5.2). 서버는 초과 시 TX_011이다. */
export const MAX_SPLIT_DISPLAY_NAME_LENGTH = 60;

/** 나누기 전에 선택한 카테고리가 없을 때의 표시 이름 기본값(화면정의). */
export const FALLBACK_SPLIT_DISPLAY_NAME = "카테고리";

/**
 * 표시 이름 입력값을 정리한다. 앞뒤 공백을 제거하고, 비어 있으면 기본값(나누기 전에 선택한 카테고리명,
 * 없었으면 "카테고리")으로 채운다(화면정의, 예외처리).
 */
export function resolveSplitDisplayName(input: string, defaultName: string): string {
  const trimmed = input.trim();
  return trimmed.length > 0 ? trimmed : defaultName;
}

/**
 * 닫은 상태 표시: 입력한 표시 이름을 그대로 보여준다("외 N" 없음). 표시 이름이 없는 기존 나눔 데이터는
 * 대표 카테고리명만 표시한다.
 */
export function formatSplitSummary(
  items: SplitItem[],
  displayName: string | null,
  categoryNameOf: (id: number) => string
): string {
  if (items.length === 0) return "";
  if (displayName) return displayName;
  return categoryNameOf(pickRepresentativeItem(items).categoryId);
}

/**
 * 거래 목록·검색·상세 맨 위의 카테고리 자리 표시. 나눈 결제는 표시 이름을 그대로 보여주고,
 * 표시 이름이 없는 기존 나눔 데이터와 나누지 않은 결제는 대표 카테고리명을 보여준다.
 */
export function categoryDisplayName(tx: {
  category_name: string;
  category_split_yn?: boolean;
  split_display_name?: string | null;
}): string {
  return tx.category_split_yn && tx.split_display_name ? tx.split_display_name : tx.category_name;
}

export function itemsToAllocationInputs(items: SplitItem[]): AllocationInput[] {
  return items.map((item) => ({
    ...(item.newName === undefined
      ? { category_id: item.categoryId }
      : { category_name: item.newName }),
    amount: item.amount,
    ...(item.itemName ? { item_name: item.itemName } : {})
  }));
}

export function allocationsToItems(allocations: TransactionAllocation[] | undefined): SplitItem[] {
  return [...(allocations ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((allocation) => ({
      categoryId: allocation.category_id,
      amount: allocation.amount,
      itemName: allocation.item_name ?? ""
    }));
}

export function isSameSplit(a: SplitItem[] | null, b: SplitItem[] | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.categoryId === b[index].categoryId &&
        item.newName === b[index].newName &&
        item.amount === b[index].amount &&
        item.itemName === b[index].itemName
    )
  );
}
