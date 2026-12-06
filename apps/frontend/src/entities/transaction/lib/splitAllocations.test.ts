import {
  FALLBACK_SPLIT_DISPLAY_NAME,
  allocationsToItems,
  categoryDisplayName,
  resolveSplitDisplayName,
  draftRowsToItems,
  evaluateDraftRows,
  formatSplitAmount,
  formatSplitSummary,
  isSameSplit,
  itemsToAllocationInputs,
  itemsToDraftRows,
  parseSplitAmount,
  pickRepresentativeItem,
  sumItems,
  type SplitDraftRow,
  type SplitItem
} from "./splitAllocations";

const row = (categoryId: number, amountStr: string, itemName = ""): SplitDraftRow => ({
  key: `k-${categoryId}-${amountStr}`,
  categoryId,
  amountStr,
  itemName
});

describe("splitAllocations", () => {
  it("금액 문자열을 정수로 파싱하고 쉼표 형식으로 되돌린다", () => {
    expect(parseSplitAmount("32,000")).toBe(32000);
    expect(parseSplitAmount("")).toBe(0);
    expect(parseSplitAmount("abc")).toBe(0);
    expect(formatSplitAmount(32000)).toBe("32,000");
    expect(formatSplitAmount(0)).toBe("");
  });

  it("합계가 총액과 같고 모든 행이 채워졌을 때만 확인할 수 있다", () => {
    expect(evaluateDraftRows([row(1, "40,000"), row(4, "20,000")], 60000)).toEqual({
      sum: 60000,
      remaining: 0,
      canConfirm: true
    });
    expect(evaluateDraftRows([row(1, "40,000")], 60000)).toMatchObject({ remaining: 20000, canConfirm: false });
    expect(evaluateDraftRows([row(1, "70,000")], 60000)).toMatchObject({ remaining: -10000, canConfirm: false });
    expect(evaluateDraftRows([row(0, "60,000")], 60000).canConfirm).toBe(false);
    expect(evaluateDraftRows([row(1, "60,000"), row(4, "")], 60000).canConfirm).toBe(false);
    expect(evaluateDraftRows([row(1, "")], 0).canConfirm).toBe(false);
  });

  it("행을 항목으로 바꿀 때 품목명 앞뒤 공백을 제거한다", () => {
    expect(draftRowsToItems([row(1, "1,000", "  우유 ")])).toEqual([
      { categoryId: 1, amount: 1000, itemName: "우유" }
    ]);
  });

  it("대표 항목은 금액이 가장 큰 항목이고 동률이면 앞선 행이다", () => {
    const items: SplitItem[] = [
      { categoryId: 4, amount: 10, itemName: "" },
      { categoryId: 1, amount: 30, itemName: "" },
      { categoryId: 9, amount: 30, itemName: "" }
    ];
    expect(pickRepresentativeItem(items).categoryId).toBe(1);
  });

  it("닫힌 상태 요약은 입력한 표시 이름을 그대로 보여주고(외 N 없음), 없으면 대표 카테고리명만 보여준다", () => {
    const names: Record<number, string> = { 1: "식비", 4: "생활" };
    const nameOf = (id: number) => names[id] ?? "";
    const items: SplitItem[] = [
      { categoryId: 4, amount: 20, itemName: "" },
      { categoryId: 1, amount: 40, itemName: "" }
    ];
    expect(formatSplitSummary(items, "마트 장보기", nameOf)).toBe("마트 장보기");
    expect(formatSplitSummary(items, null, nameOf)).toBe("식비");
    expect(formatSplitSummary([], "마트 장보기", nameOf)).toBe("");
  });

  it("표시 이름 입력을 정리하고 비우면 기본값으로 채운다", () => {
    expect(resolveSplitDisplayName("  마트 장보기 ", "식비")).toBe("마트 장보기");
    expect(resolveSplitDisplayName("   ", "식비")).toBe("식비");
    expect(resolveSplitDisplayName("", FALLBACK_SPLIT_DISPLAY_NAME)).toBe("카테고리");
  });

  it("목록·상세의 카테고리 자리는 나눈 결제의 표시 이름을, 없으면 대표 카테고리명을 쓴다", () => {
    expect(
      categoryDisplayName({ category_name: "식비", category_split_yn: true, split_display_name: "마트 장보기" })
    ).toBe("마트 장보기");
    expect(categoryDisplayName({ category_name: "식비", category_split_yn: true, split_display_name: null })).toBe("식비");
    expect(categoryDisplayName({ category_name: "식비", category_split_yn: false, split_display_name: "무시" })).toBe("식비");
    expect(categoryDisplayName({ category_name: "식비" })).toBe("식비");
  });

  it("API 요청 항목은 품목명이 비어 있으면 item_name을 보내지 않는다", () => {
    expect(
      itemsToAllocationInputs([
        { categoryId: 1, amount: 100, itemName: "식재료" },
        { categoryId: 4, amount: 50, itemName: "" }
      ])
    ).toEqual([{ category_id: 1, amount: 100, item_name: "식재료" }, { category_id: 4, amount: 50 }]);
  });

  it("서버 항목은 sort_order 순으로 정렬해 항목으로 변환한다", () => {
    expect(
      allocationsToItems([
        { category_id: 4, category_name: "생활", icon_id: 0, amount: 20, item_name: null, sort_order: 2 },
        { category_id: 1, category_name: "식비", icon_id: 0, amount: 40, item_name: "식재료", sort_order: 1 }
      ])
    ).toEqual([
      { categoryId: 1, amount: 40, itemName: "식재료" },
      { categoryId: 4, amount: 20, itemName: "" }
    ]);
    expect(allocationsToItems(undefined)).toEqual([]);
  });

  it("항목 ↔ 입력 행 변환은 값을 보존하고 합계를 계산한다", () => {
    const items: SplitItem[] = [
      { categoryId: 1, amount: 40000, itemName: "a" },
      { categoryId: 4, amount: 20000, itemName: "" }
    ];
    expect(sumItems(items)).toBe(60000);
    expect(draftRowsToItems(itemsToDraftRows(items))).toEqual(items);
  });

  it("isSameSplit은 null·길이·값 차이를 구분한다", () => {
    const a: SplitItem[] = [{ categoryId: 1, amount: 10, itemName: "" }];
    expect(isSameSplit(null, null)).toBe(true);
    expect(isSameSplit(a, null)).toBe(false);
    expect(isSameSplit(a, [{ ...a[0] }])).toBe(true);
    expect(isSameSplit(a, [{ ...a[0], amount: 11 }])).toBe(false);
    expect(isSameSplit(a, [...a, ...a])).toBe(false);
  });
});
