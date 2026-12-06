import {
  MAX_ALLOCATION_COUNT,
  MAX_ITEM_NAME_LENGTH,
  assertAllocationSum,
  MAX_SPLIT_DISPLAY_NAME_LENGTH,
  normalizeAllocations,
  normalizeSplitDisplayName,
  pickRepresentativeCategoryId
} from "./allocation.policy";

describe("allocation.policy (#461)", () => {
  describe("normalizeAllocations", () => {
    it("category_id·amount·item_name을 정규화하고 배열 순서를 유지한다", () => {
      const items = normalizeAllocations([
        { category_id: 1, amount: 32000, item_name: " 식재료 " },
        { category_id: 4, amount: 18000 },
        { category_id: 9, amount: 10000, item_name: "   " }
      ]);
      expect(items).toEqual([
        { categoryId: 1n, amount: 32000, itemName: "식재료" },
        { categoryId: 4n, amount: 18000, itemName: null },
        { categoryId: 9n, amount: 10000, itemName: null }
      ]);
    });

    it("품목명 정확히 60자는 허용한다", () => {
      const name = "가".repeat(MAX_ITEM_NAME_LENGTH);
      expect(normalizeAllocations([{ category_id: 1, amount: 1, item_name: name }])[0].itemName).toBe(
        name
      );
    });

    it.each([
      ["품목명 61자", [{ category_id: 1, amount: 1000, item_name: "가".repeat(61) }]],
      ["금액 0", [{ category_id: 1, amount: 0 }]],
      ["금액 음수", [{ category_id: 1, amount: -1 }]],
      ["금액 소수", [{ category_id: 1, amount: 10.5 }]],
      ["금액 문자열", [{ category_id: 1, amount: "1000" }]],
      ["카테고리 0", [{ category_id: 0, amount: 1000 }]],
      ["카테고리 누락", [{ amount: 1000 }]],
      ["품목명 숫자", [{ category_id: 1, amount: 1000, item_name: 3 }]],
      ["항목이 객체가 아님", ["식비"]],
      ["빈 배열", []],
      ["배열이 아님", "x"],
      [
        "항목 수 초과",
        Array.from({ length: MAX_ALLOCATION_COUNT + 1 }, () => ({ category_id: 1, amount: 1 }))
      ]
    ])("%s → TX_011", (_label, raw) => {
      expect(() => normalizeAllocations(raw)).toThrow(expect.objectContaining({ code: "TX_011" }));
    });
  });

  describe("normalizeSplitDisplayName", () => {
    it("앞뒤 공백을 제거하고, 없거나 빈 값이면 null이다", () => {
      expect(normalizeSplitDisplayName("  마트 장보기 ")).toBe("마트 장보기");
      expect(normalizeSplitDisplayName("   ")).toBeNull();
      expect(normalizeSplitDisplayName("")).toBeNull();
      expect(normalizeSplitDisplayName(undefined)).toBeNull();
      expect(normalizeSplitDisplayName(null)).toBeNull();
    });

    it("60자는 허용하고 61자는 TX_011이다(공백 제거 후 길이 기준)", () => {
      expect(normalizeSplitDisplayName("가".repeat(MAX_SPLIT_DISPLAY_NAME_LENGTH))).toHaveLength(60);
      expect(normalizeSplitDisplayName(` ${"가".repeat(60)} `)).toHaveLength(60);
      expect(() => normalizeSplitDisplayName("가".repeat(61))).toThrow(
        expect.objectContaining({ code: "TX_011" })
      );
    });

    it("문자열이 아니면 TX_011이다", () => {
      expect(() => normalizeSplitDisplayName(123)).toThrow(expect.objectContaining({ code: "TX_011" }));
    });
  });

  describe("assertAllocationSum", () => {
    const items = [
      { categoryId: 1n, amount: 32000, itemName: null },
      { categoryId: 4n, amount: 28000, itemName: null }
    ];
    it("합계가 총액과 같으면 통과한다", () => {
      expect(() => assertAllocationSum(items, 60000)).not.toThrow();
    });
    it.each([59999, 60001])("합계가 총액(%i)과 다르면 TX_010", (total) => {
      expect(() => assertAllocationSum(items, total)).toThrow(
        expect.objectContaining({ code: "TX_010" })
      );
    });
  });

  describe("pickRepresentativeCategoryId", () => {
    it("금액이 가장 큰 항목의 카테고리", () => {
      expect(
        pickRepresentativeCategoryId([
          { categoryId: 1n, amount: 10000, itemName: null },
          { categoryId: 2n, amount: 30000, itemName: null },
          { categoryId: 3n, amount: 20000, itemName: null }
        ])
      ).toBe(2n);
    });
    it("동률이면 앞선 행", () => {
      expect(
        pickRepresentativeCategoryId([
          { categoryId: 5n, amount: 20000, itemName: null },
          { categoryId: 6n, amount: 20000, itemName: null }
        ])
      ).toBe(5n);
    });
  });
});
