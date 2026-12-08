import { Decimal } from "@prisma/client/runtime/library";
import { TransactionsRepository } from "../infrastructure/transactions.repository";
import { TransactionsService } from "./transactions.service";

jest.mock("../../../common/utils/date.util", () => ({
  getTodayInTimezone: jest.fn(() => "2026-06-20")
}));

const saved = {
  transactionId: 1n,
  categorySplitYn: false,
  splitDisplayName: null,
  updatedAt: new Date("2026-06-20T03:00:00Z"),
  syncedAt: null
};

const repo = {
  findCard: jest.fn(),
  findCategory: jest.fn(),
  findAllocationCategories: jest.fn(),
  findCategoriesByNames: jest.fn(),
  findDefaultIconId: jest.fn(),
  findInstallmentById: jest.fn(),
  replaceInstallmentAllocations: jest.fn(),
  create: jest.fn()
};

const service = new TransactionsService(repo as unknown as TransactionsRepository);

const base = {
  userId: 1n,
  walletType: "CARD" as const,
  walletId: 1n,
  transactionType: "EXPENSE" as const,
  amount: 60000,
  transactionDate: "2026-06-20"
};

describe("카테고리 직접 입력 (#461)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    repo.findCard.mockResolvedValue({ cardId: 1n });
    repo.findAllocationCategories.mockResolvedValue([{ categoryId: 1n, show: true }]);
    repo.findCategoriesByNames.mockResolvedValue([]);
    repo.findDefaultIconId.mockResolvedValue(35n);
    repo.create.mockResolvedValue(saved);
  });

  it("없는 이름은 저장 트랜잭션에서 만들 목록으로 넘기고, 같은 이름은 1개로 합친다", async () => {
    await service.createTransaction({
      ...base,
      allocations: [
        { category_id: 1, amount: 10000 },
        { category_name: " 반려동물 ", amount: 30000 },
        { category_name: "반려동물", amount: 20000 }
      ]
    });

    const input = repo.create.mock.calls[0][0];
    expect(input.newCategories).toEqual({
      userId: 1n,
      iconId: 35n,
      entries: [{ tempId: -1n, name: "반려동물" }]
    });
    expect(input.allocations.map((item: { categoryId: bigint }) => item.categoryId)).toEqual([
      1n,
      -1n,
      -1n
    ]);
    expect(input.categoryId).toBe(-1n);
    expect(repo.findDefaultIconId).toHaveBeenCalledWith("ellipsis");
  });

  it("표시 중인 같은 이름이 있으면 새로 만들지 않고 그 카테고리를 쓴다", async () => {
    repo.findCategoriesByNames.mockResolvedValue([
      { categoryId: 7n, categoryName: "식비", show: true }
    ]);

    await service.createTransaction({ ...base, categoryName: "식비" });

    const input = repo.create.mock.calls[0][0];
    expect(input.categoryId).toBe(7n);
    expect(input.newCategories).toBeUndefined();
  });

  it("숨김 카테고리와 같은 이름이면 CATEGORY_004로 거절하고 저장하지 않는다", async () => {
    repo.findCategoriesByNames.mockResolvedValue([
      { categoryId: 7n, categoryName: "문화", show: false }
    ]);

    await expect(
      service.createTransaction({
        ...base,
        allocations: [
          { category_id: 1, amount: 40000 },
          { category_name: "문화", amount: 20000 }
        ]
      })
    ).rejects.toMatchObject({ response: expect.anything() });
    await expect(service.createTransaction({ ...base, categoryName: "문화" })).rejects.toThrow(
      "숨김 상태"
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it.each([
    ["공백", "   "],
    ["16자", "가".repeat(16)]
  ])("%s 이름은 저장하지 않는다", async (_label, name) => {
    await expect(service.createTransaction({ ...base, categoryName: name })).rejects.toThrow(
      "카테고리명은"
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("합계가 다르면 카테고리를 해석하기 전에 거절한다", async () => {
    await expect(
      service.createTransaction({
        ...base,
        allocations: [{ category_name: "반려동물", amount: 1000 }]
      })
    ).rejects.toThrow("합계");
    expect(repo.findCategoriesByNames).not.toHaveBeenCalled();
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("카테고리 ID와 직접 입력을 함께 보내거나 카드가 아닌 거래면 거절한다", async () => {
    await expect(
      service.createTransaction({ ...base, categoryId: 1n, categoryName: "반려동물" })
    ).rejects.toThrow("하나만");
    await expect(
      service.createTransaction({ ...base, walletType: "ACCOUNT", categoryName: "반려동물" })
    ).rejects.toThrow("카드 지출");
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("할부 나눔 해제에서도 직접 입력 카테고리를 만들 목록으로 넘긴다", async () => {
    repo.findInstallmentById.mockResolvedValue({ installmentId: 10n, userId: 1n });
    repo.replaceInstallmentAllocations.mockResolvedValue({
      installmentId: 10n,
      updatedAt: new Date("2026-06-20T03:00:00Z"),
      originalAmount: new Decimal(900000)
    });

    await service.reclassifyInstallment({
      installmentId: 10n,
      userId: 1n,
      allocations: null,
      categoryName: "가전"
    });

    expect(repo.replaceInstallmentAllocations).toHaveBeenCalledWith(10n, 1n, -1n, null, null, {
      userId: 1n,
      iconId: 35n,
      entries: [{ tempId: -1n, name: "가전" }]
    });
  });
});
