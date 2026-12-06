import { Decimal } from "@prisma/client/runtime/library";
import { TransactionsRepository } from "../infrastructure/transactions.repository";
import { TransactionsService } from "./transactions.service";

jest.mock("../../../common/utils/date.util", () => ({
  getTodayInTimezone: jest.fn(() => "2026-06-20")
}));

const dec = (n: number) => new Decimal(n);

function makeTx(overrides: Record<string, unknown> = {}) {
  return {
    transactionId: 1n,
    userId: 1n,
    categoryId: 1n,
    walletId: 1n,
    syncClientId: null,
    clientTempId: null,
    transactionType: "EXPENSE",
    walletType: "CARD",
    amount: dec(60000),
    transactionDate: new Date("2026-06-20"),
    memo: null,
    installmentId: null,
    installmentSeq: null,
    installmentTotalCount: null,
    interest: 0,
    transferGroupId: null,
    nextMonthCashYn: false,
    fixedExpenseYn: false,
    autoRegisteredYn: false,
    categorySplitYn: false,
    splitDisplayName: null,
    deletedYn: false,
    syncedAt: new Date("2026-06-20T03:00:00Z"),
    createdAt: new Date("2026-06-20T03:00:00Z"),
    updatedAt: new Date("2026-06-20T03:00:00Z"),
    category: { categoryId: 1n, categoryName: "식비" },
    cardInstallment: null,
    ...overrides
  };
}

function makeInstallment(overrides: Record<string, unknown> = {}) {
  return {
    installmentId: 10n,
    userId: 1n,
    cardId: 1n,
    categoryId: 1n,
    originalAmount: dec(900000),
    installmentMonths: 3,
    purchaseDate: new Date("2026-06-20"),
    memo: null,
    categorySplitYn: false,
    splitDisplayName: null,
    deletedYn: false,
    createdAt: new Date("2026-06-20T03:00:00Z"),
    updatedAt: new Date("2026-06-20T03:00:00Z"),
    ...overrides
  };
}

const mockRepo = {
  findById: jest.fn(),
  findCard: jest.fn(),
  findAccount: jest.fn(),
  findOwnedAccount: jest.fn(),
  findOwnedCard: jest.fn(),
  findCategory: jest.fn(),
  findAllocationCategories: jest.fn(),
  findInstallmentById: jest.fn(),
  isLinkedToFixedExpenseAutoItem: jest.fn(),
  create: jest.fn(),
  createWithAccountBalanceUpdate: jest.fn(),
  createInstallmentWithTransactions: jest.fn(),
  replaceInstallmentAllocations: jest.fn(),
  findTransactionAllocations: jest.fn(),
  findInstallmentAllocations: jest.fn(),
  findAccountTransactionsForBalance: jest.fn(),
  updateWithBalances: jest.fn(),
  softDeleteWithBalance: jest.fn()
} as unknown as TransactionsRepository;

const cats = (...entries: Array<[bigint, boolean]>) =>
  entries.map(([categoryId, show]) => ({ categoryId, show }));

const baseCreate = {
  userId: 1n,
  walletType: "CARD" as const,
  walletId: 1n,
  transactionType: "EXPENSE" as const,
  amount: 60000,
  transactionDate: "2026-06-20"
};

const threeItems = [
  { category_id: 1, amount: 32000, item_name: "식재료" },
  { category_id: 4, amount: 18000 },
  { category_id: 9, amount: 10000, item_name: "화장품" }
];

describe("TransactionsService - 나눠 등록 쓰기 (#461)", () => {
  let service: TransactionsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
    (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
    (mockRepo.findAllocationCategories as jest.Mock).mockResolvedValue(
      cats([1n, true], [4n, true], [9n, true], [5n, true])
    );
    (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
    (mockRepo.findOwnedCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
    const account = {
      accountId: 1n,
      deletedYn: false,
      initialBalance: dec(1000000),
      allowNegativeBalance: false,
      negativeBalanceLimit: dec(0)
    };
    (mockRepo.findAccount as jest.Mock).mockResolvedValue(account);
    (mockRepo.findOwnedAccount as jest.Mock).mockResolvedValue(account);
    (mockRepo.findAccountTransactionsForBalance as jest.Mock).mockResolvedValue([]);
    (mockRepo.isLinkedToFixedExpenseAutoItem as jest.Mock).mockResolvedValue(false);
    (mockRepo.findTransactionAllocations as jest.Mock).mockResolvedValue([]);
    (mockRepo.findInstallmentAllocations as jest.Mock).mockResolvedValue([]);
    (mockRepo.create as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
    (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
  });

  describe("createTransaction", () => {
    it("카드 일시불 allocations를 항목과 함께 저장하고 대표 카테고리(금액 최대)를 상위 category_id로 쓴다", async () => {
      const result = await service.createTransaction({ ...baseCreate, allocations: threeItems });

      expect(mockRepo.findCategory).not.toHaveBeenCalled();
      const input = (mockRepo.create as jest.Mock).mock.calls[0][0];
      expect(input.categoryId).toBe(1n);
      expect(input.allocations).toEqual([
        { categoryId: 1n, amount: 32000, itemName: "식재료" },
        { categoryId: 4n, amount: 18000, itemName: null },
        { categoryId: 9n, amount: 10000, itemName: "화장품" }
      ]);
      expect(result.category_split_yn).toBe(true);
    });

    it("allocations가 있으면 요청의 category_id는 무시한다", async () => {
      await service.createTransaction({
        ...baseCreate,
        categoryId: 77n,
        allocations: [
          { category_id: 4, amount: 40000 },
          { category_id: 1, amount: 20000 }
        ]
      });
      expect((mockRepo.create as jest.Mock).mock.calls[0][0].categoryId).toBe(4n);
    });

    it("allocations가 없으면 기존 단일 카테고리 동작이며 category_split_yn=false", async () => {
      (mockRepo.create as jest.Mock).mockResolvedValue(makeTx());
      const result = await service.createTransaction({ ...baseCreate, categoryId: 1n });
      const input = (mockRepo.create as jest.Mock).mock.calls[0][0];
      expect(input).not.toHaveProperty("allocations");
      expect(result.category_split_yn).toBe(false);
    });

    it("allocations도 category_id도 없으면 VALIDATION_001", async () => {
      await expect(service.createTransaction({ ...baseCreate })).rejects.toMatchObject({
        code: "VALIDATION_001"
      });
    });

    it("항목 합계가 결제 총액과 다르면 TX_010이며 저장하지 않는다", async () => {
      await expect(
        service.createTransaction({
          ...baseCreate,
          allocations: [
            { category_id: 1, amount: 30000 },
            { category_id: 4, amount: 29999 }
          ]
        })
      ).rejects.toMatchObject({ code: "TX_010" });
      expect(mockRepo.create).not.toHaveBeenCalled();
    });

    it("품목명 61자는 TX_011", async () => {
      await expect(
        service.createTransaction({
          ...baseCreate,
          allocations: [{ category_id: 1, amount: 60000, item_name: "가".repeat(61) }]
        })
      ).rejects.toMatchObject({ code: "TX_011" });
    });

    it("숨김 처리된 카테고리를 새로 선택하면 TX_011", async () => {
      (mockRepo.findAllocationCategories as jest.Mock).mockResolvedValue(
        cats([1n, true], [4n, false])
      );
      await expect(
        service.createTransaction({
          ...baseCreate,
          allocations: [
            { category_id: 1, amount: 30000 },
            { category_id: 4, amount: 30000 }
          ]
        })
      ).rejects.toMatchObject({ code: "TX_011" });
    });

    it("존재하지 않는 카테고리는 CATEGORY_002", async () => {
      (mockRepo.findAllocationCategories as jest.Mock).mockResolvedValue(cats([1n, true]));
      await expect(
        service.createTransaction({
          ...baseCreate,
          allocations: [
            { category_id: 1, amount: 30000 },
            { category_id: 999, amount: 30000 }
          ]
        })
      ).rejects.toMatchObject({ code: "CATEGORY_002" });
    });

    it("계좌 지출에 allocations를 보내면 TX_012", async () => {
      await expect(
        service.createTransaction({ ...baseCreate, walletType: "ACCOUNT", allocations: threeItems })
      ).rejects.toMatchObject({ code: "TX_012" });
      expect(mockRepo.createWithAccountBalanceUpdate).not.toHaveBeenCalled();
    });

    it("카드 수입은 allocations와 함께여도 TX_007", async () => {
      await expect(
        service.createTransaction({ ...baseCreate, transactionType: "INCOME", allocations: threeItems })
      ).rejects.toMatchObject({ code: "TX_007" });
    });

    it("할부 + allocations는 최초 원금 기준 항목을 할부 생성에 전달한다", async () => {
      const installment = makeInstallment({ categorySplitYn: true, categoryId: 5n });
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({
        installment,
        transactions: [
          makeTx({ transactionId: 101n, installmentSeq: 1, installmentId: 10n, amount: dec(300000) })
        ]
      });

      const result = await service.createTransaction({
        ...baseCreate,
        amount: 900000,
        installmentMonths: 3,
        allocations: [
          { category_id: 5, amount: 600000, item_name: "냉장고" },
          { category_id: 1, amount: 300000 }
        ]
      });

      const [input] = (mockRepo.createInstallmentWithTransactions as jest.Mock).mock.calls[0];
      expect(input.categoryId).toBe(5n);
      expect(input.originalAmount).toBe(900000);
      expect(input.allocations).toEqual([
        { categoryId: 5n, amount: 600000, itemName: "냉장고" },
        { categoryId: 1n, amount: 300000, itemName: null }
      ]);
      expect(result.category_split_yn).toBe(true);
    });

    it("할부 항목 합계가 최초 원금과 다르면 TX_010", async () => {
      await expect(
        service.createTransaction({
          ...baseCreate,
          amount: 900000,
          installmentMonths: 3,
          allocations: [{ category_id: 1, amount: 300000 }]
        })
      ).rejects.toMatchObject({ code: "TX_010" });
      expect(mockRepo.createInstallmentWithTransactions).not.toHaveBeenCalled();
    });
  });

  describe("updateTransaction", () => {
    it("나누지 않은 카드 일시불에 allocations를 지정하면 항목을 만들고 대표 카테고리·나눔 여부를 갱신한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());

      const result = await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        allocations: threeItems
      });

      const [, updateData, , change] = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
      expect(updateData.categorySplitYn).toBe(true);
      expect(updateData.category).toEqual({ connect: { categoryId: 1n } });
      expect(change.userId).toBe(1n);
      expect(change.items).toHaveLength(3);
      expect(result.category_split_yn).toBe(true);
    });

    it("금액 변경과 함께 새 총액에 맞는 allocations를 보내면 새 총액 기준으로 검증한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      (mockRepo.findTransactionAllocations as jest.Mock).mockResolvedValue([
        { categoryId: 1n, amount: dec(60000), itemName: null, sortOrder: 1 }
      ]);

      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        amount: 70000,
        allocations: [
          { category_id: 1, amount: 40000 },
          { category_id: 4, amount: 30000 }
        ]
      });
      expect(mockRepo.updateWithBalances).toHaveBeenCalledTimes(1);

      await expect(
        service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          amount: 70000,
          allocations: [
            { category_id: 1, amount: 40000 },
            { category_id: 4, amount: 20000 }
          ]
        })
      ).rejects.toMatchObject({ code: "TX_010" });
    });

    it("이미 저장된 항목이 쓰는 숨김 카테고리는 항목을 다시 보내도 허용한다(새로 선택만 막는다)", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      (mockRepo.findTransactionAllocations as jest.Mock).mockResolvedValue([
        { categoryId: 4n, amount: dec(30000), itemName: null, sortOrder: 1 },
        { categoryId: 1n, amount: dec(30000), itemName: null, sortOrder: 2 }
      ]);
      (mockRepo.findAllocationCategories as jest.Mock).mockResolvedValue(cats([1n, true], [4n, false]));

      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        allocations: [
          { category_id: 4, amount: 40000 },
          { category_id: 1, amount: 20000 }
        ]
      });
      expect(mockRepo.updateWithBalances).toHaveBeenCalledTimes(1);

      // 기존 항목에 없는 숨김 카테고리를 새로 고르면 거부
      (mockRepo.findAllocationCategories as jest.Mock).mockResolvedValue(
        cats([1n, true], [4n, true], [9n, false])
      );
      await expect(
        service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          allocations: [
            { category_id: 9, amount: 40000 },
            { category_id: 1, amount: 20000 }
          ]
        })
      ).rejects.toMatchObject({ code: "TX_011" });
    });

    it("allocations:null + category_id는 항목을 모두 지우고 단일 카테고리로 되돌린다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(makeTx());

      const result = await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        allocations: null,
        categoryId: 5
      });

      const [, updateData, , change] = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
      expect(updateData.categorySplitYn).toBe(false);
      expect(updateData.category).toEqual({ connect: { categoryId: 5n } });
      expect(change).toEqual({ userId: 1n, items: null });
      expect(result.category_split_yn).toBe(false);
    });

    it("allocations:null인데 category_id가 없으면 VALIDATION_001", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: null })
      ).rejects.toMatchObject({ code: "VALIDATION_001" });
    });

    it("나누지 않은 거래의 allocations:null은 항목 변경 없이 카테고리만 적용한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());
      (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(makeTx());

      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        allocations: null,
        categoryId: 5
      });
      const call = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
      expect(call).toHaveLength(3);
      expect(call[1]).not.toHaveProperty("categorySplitYn");
    });

    describe("나눈 일시불을 allocations 없이 수정", () => {
      beforeEach(() => {
        (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      });

      it("메모·날짜만 바꾸면 항목은 그대로 두고 수정한다", async () => {
        await service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          memo: "수정",
          transactionDate: "2026-06-19"
        });
        const call = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
        expect(call).toHaveLength(3);
        expect(call[1]).not.toHaveProperty("categorySplitYn");
      });

      it("같은 금액·같은 대표 카테고리를 그대로 다시 보내는 요청은 허용한다", async () => {
        await service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          amount: 60000,
          categoryId: 1,
          memo: "수정"
        });
        expect(mockRepo.updateWithBalances).toHaveBeenCalledTimes(1);
      });

      it("금액만 바꾸면 TX_010", async () => {
        await expect(
          service.updateTransaction({ transactionId: 1n, userId: 1n, amount: 70000 })
        ).rejects.toMatchObject({ code: "TX_010" });
        expect(mockRepo.updateWithBalances).not.toHaveBeenCalled();
      });

      it("카테고리만 바꾸면 TX_012", async () => {
        await expect(
          service.updateTransaction({ transactionId: 1n, userId: 1n, categoryId: 5 })
        ).rejects.toMatchObject({ code: "TX_012" });
      });

      it("allocations:null 없이 계좌로 바꾸면 TX_012", async () => {
        await expect(
          service.updateTransaction({
            transactionId: 1n,
            userId: 1n,
            walletType: "ACCOUNT",
            walletId: 1
          })
        ).rejects.toMatchObject({ code: "TX_012" });
      });

      it("allocations:null + category_id와 함께 계좌로 바꾸면 항목을 지우고 변경한다", async () => {
        (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(makeTx({ walletType: "ACCOUNT" }));
        await service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          walletType: "ACCOUNT",
          walletId: 1,
          allocations: null,
          categoryId: 5
        });
        const [, updateData, , change] = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
        expect(updateData.walletType).toBe("ACCOUNT");
        expect(updateData.categorySplitYn).toBe(false);
        expect(change.items).toBeNull();
      });

      it("다른 카드로 바꾸는 수정은 항목을 유지한다", async () => {
        await service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          walletType: "CARD",
          walletId: 2
        });
        const call = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
        expect(call).toHaveLength(3);
        expect(call[1].walletId).toBe(2n);
      });
    });

    it("할부 회차 거래에 allocations를 지정하면 TX_012", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ installmentId: 10n, installmentSeq: 1, cardInstallment: makeInstallment() })
      );
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: threeItems })
      ).rejects.toMatchObject({ code: "TX_012" });
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: null, categoryId: 1 })
      ).rejects.toMatchObject({ code: "TX_012" });
    });

    it("계좌 거래에 allocations를 지정하면 TX_012", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT", transactionType: "EXPENSE" })
      );
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: threeItems })
      ).rejects.toMatchObject({ code: "TX_012" });
    });

    it("자동등록 거래(auto_registered_yn)에 allocations를 지정하면 TX_013", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ autoRegisteredYn: true }));
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: threeItems })
      ).rejects.toMatchObject({ code: "TX_013" });
    });

    it("자동등록 항목에 연결된 거래에 allocations를 지정하면 TX_013", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());
      (mockRepo.isLinkedToFixedExpenseAutoItem as jest.Mock).mockResolvedValue(true);
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: threeItems })
      ).rejects.toMatchObject({ code: "TX_013" });
    });

    it("allocations만 보내도 수정 가능한 필드가 있는 요청으로 본다(VALIDATION_001 아님)", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());
      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: threeItems })
      ).resolves.toBeDefined();
    });
  });

  describe("reclassifyInstallment", () => {
    const command = { installmentId: 10n, userId: 1n };

    beforeEach(() => {
      (mockRepo.findInstallmentById as jest.Mock).mockResolvedValue(makeInstallment());
      (mockRepo.replaceInstallmentAllocations as jest.Mock).mockResolvedValue(
        makeInstallment({ categorySplitYn: true, categoryId: 5n })
      );
      (mockRepo.findInstallmentAllocations as jest.Mock).mockResolvedValue([
        { categoryId: 5n, categoryName: "전자제품", iconId: 12n, amount: dec(600000), itemName: "냉장고", sortOrder: 1 },
        { categoryId: 1n, categoryName: "생활비", iconId: 3n, amount: dec(300000), itemName: null, sortOrder: 2 }
      ]);
    });

    it("최초 원금과 합이 같은 항목으로 전체 교체하고 대표 카테고리를 갱신한다", async () => {
      const result = await service.reclassifyInstallment({
        ...command,
        allocations: [
          { category_id: 5, amount: 600000, item_name: "냉장고" },
          { category_id: 1, amount: 300000 }
        ]
      });

      expect(mockRepo.replaceInstallmentAllocations).toHaveBeenCalledWith(
        10n,
        1n,
        5n,
        [
          { categoryId: 5n, amount: 600000, itemName: "냉장고" },
          { categoryId: 1n, amount: 300000, itemName: null }
        ],
        null
      );
      expect(result).toMatchObject({ installment_id: 10, category_split_yn: true });
      expect(result.allocations).toEqual([
        { category_id: 5, category_name: "전자제품", icon_id: 12, amount: 600000, item_name: "냉장고", sort_order: 1 },
        { category_id: 1, category_name: "생활비", icon_id: 3, amount: 300000, item_name: null, sort_order: 2 }
      ]);
    });

    it("합계가 최초 원금과 다르면 TX_010", async () => {
      await expect(
        service.reclassifyInstallment({
          ...command,
          allocations: [{ category_id: 5, amount: 800000 }]
        })
      ).rejects.toMatchObject({ code: "TX_010" });
      expect(mockRepo.replaceInstallmentAllocations).not.toHaveBeenCalled();
    });

    it("항목 값 오류는 TX_011", async () => {
      await expect(
        service.reclassifyInstallment({ ...command, allocations: [{ category_id: 5, amount: 0 }] })
      ).rejects.toMatchObject({ code: "TX_011" });
    });

    it("존재하지 않거나 삭제된 할부는 TX_005", async () => {
      (mockRepo.findInstallmentById as jest.Mock).mockResolvedValue(null);
      await expect(
        service.reclassifyInstallment({ ...command, allocations: [{ category_id: 5, amount: 900000 }] })
      ).rejects.toMatchObject({ code: "TX_005" });
    });

    it("다른 사용자의 할부는 AUTH_009", async () => {
      (mockRepo.findInstallmentById as jest.Mock).mockResolvedValue(makeInstallment({ userId: 2n }));
      await expect(
        service.reclassifyInstallment({ ...command, allocations: [{ category_id: 5, amount: 900000 }] })
      ).rejects.toMatchObject({ code: "AUTH_009" });
    });

    it("존재하지 않는 카테고리는 CATEGORY_002", async () => {
      (mockRepo.findAllocationCategories as jest.Mock).mockResolvedValue([]);
      await expect(
        service.reclassifyInstallment({ ...command, allocations: [{ category_id: 5, amount: 900000 }] })
      ).rejects.toMatchObject({ code: "CATEGORY_002" });
    });

    it("allocations:null + category_id는 나눔을 해제한다", async () => {
      (mockRepo.replaceInstallmentAllocations as jest.Mock).mockResolvedValue(
        makeInstallment({ categorySplitYn: false, categoryId: 5n })
      );
      const result = await service.reclassifyInstallment({ ...command, allocations: null, categoryId: 5 });
      expect(mockRepo.replaceInstallmentAllocations).toHaveBeenCalledWith(10n, 1n, 5n, null);
      expect(result).toMatchObject({ category_split_yn: false, allocations: [] });
    });

    it("allocations:null인데 category_id가 없으면 VALIDATION_001", async () => {
      await expect(
        service.reclassifyInstallment({ ...command, allocations: null })
      ).rejects.toMatchObject({ code: "VALIDATION_001" });
    });
  });

  describe("convertToInstallment - 항목 보존(#461)", () => {
    const converted = () => ({
      installment: makeInstallment({ categorySplitYn: true }),
      transactions: [
        makeTx({ transactionId: 201n, installmentSeq: 1, installmentId: 10n, amount: dec(20000) })
      ]
    });

    it("나눈 일시불을 전환하면 항목을 복사하고 원거래 삭제를 같은 트랜잭션(replaceTransactionId)에 맡긴다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      (mockRepo.findTransactionAllocations as jest.Mock).mockResolvedValue([
        { categoryId: 1n, amount: dec(40000), itemName: "식재료", sortOrder: 1 },
        { categoryId: 4n, amount: dec(20000), itemName: null, sortOrder: 2 }
      ]);
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue(converted());

      const result = await service.convertToInstallment(1n, 1n, 3);

      const [input] = (mockRepo.createInstallmentWithTransactions as jest.Mock).mock.calls[0];
      expect(input.allocations).toEqual([
        { categoryId: 1n, amount: 40000, itemName: "식재료" },
        { categoryId: 4n, amount: 20000, itemName: null }
      ]);
      expect(input.replaceTransactionId).toBe(1n);
      expect(mockRepo.softDeleteWithBalance).not.toHaveBeenCalled();
      expect(result.category_split_yn).toBe(true);
    });

    it("나누지 않은 일시불 전환도 원거래 삭제를 같은 트랜잭션에 맡기고 항목은 만들지 않는다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({
        ...converted(),
        installment: makeInstallment()
      });

      const result = await service.convertToInstallment(1n, 1n, 3);

      const [input] = (mockRepo.createInstallmentWithTransactions as jest.Mock).mock.calls[0];
      expect(input).not.toHaveProperty("allocations");
      expect(input.replaceTransactionId).toBe(1n);
      expect(mockRepo.findTransactionAllocations).not.toHaveBeenCalled();
      expect(result.category_split_yn).toBe(false);
    });
  });

  describe("표시 이름(split_display_name, #461)", () => {
    const twoItems = [
      { category_id: 1, amount: 40000 },
      { category_id: 4, amount: 20000 }
    ];

    it("등록: allocations와 함께 보낸 표시 이름은 앞뒤 공백을 제거해 저장하고 응답에 포함한다", async () => {
      (mockRepo.create as jest.Mock).mockResolvedValue(
        makeTx({ categorySplitYn: true, splitDisplayName: "마트 장보기" })
      );
      const result = await service.createTransaction({
        ...baseCreate,
        allocations: twoItems,
        splitDisplayName: "  마트 장보기  "
      });
      expect((mockRepo.create as jest.Mock).mock.calls[0][0].splitDisplayName).toBe("마트 장보기");
      expect(result.split_display_name).toBe("마트 장보기");
    });

    it("등록: 빈 표시 이름은 저장하지 않고(null), 60자는 허용하며 61자는 TX_011로 아무것도 저장하지 않는다", async () => {
      await service.createTransaction({ ...baseCreate, allocations: twoItems, splitDisplayName: "   " });
      expect((mockRepo.create as jest.Mock).mock.calls[0][0].splitDisplayName).toBeNull();

      await service.createTransaction({
        ...baseCreate,
        allocations: twoItems,
        splitDisplayName: "가".repeat(60)
      });
      expect((mockRepo.create as jest.Mock).mock.calls[1][0].splitDisplayName).toHaveLength(60);

      (mockRepo.create as jest.Mock).mockClear();
      await expect(
        service.createTransaction({
          ...baseCreate,
          allocations: twoItems,
          splitDisplayName: "가".repeat(61)
        })
      ).rejects.toMatchObject({ code: "TX_011" });
      expect(mockRepo.create).not.toHaveBeenCalled();
    });

    it("등록: 문자열이 아닌 표시 이름은 TX_011", async () => {
      await expect(
        service.createTransaction({ ...baseCreate, allocations: twoItems, splitDisplayName: 123 })
      ).rejects.toMatchObject({ code: "TX_011" });
    });

    it("등록: allocations 없이 표시 이름만 보내면 무시한다(61자여도 오류 없음)", async () => {
      (mockRepo.create as jest.Mock).mockResolvedValue(makeTx());
      await service.createTransaction({
        ...baseCreate,
        categoryId: 1n,
        splitDisplayName: "가".repeat(61)
      });
      const input = (mockRepo.create as jest.Mock).mock.calls[0][0];
      expect(input).not.toHaveProperty("splitDisplayName");
      expect(input).not.toHaveProperty("allocations");
    });

    it("등록(할부): 표시 이름을 할부에 저장한다", async () => {
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({
        installment: makeInstallment({ categorySplitYn: true, splitDisplayName: "이사 가전" }),
        transactions: [makeTx({ transactionId: 201n, installmentSeq: 1, installmentId: 10n })]
      });
      const result = await service.createTransaction({
        ...baseCreate,
        installmentMonths: 3,
        allocations: twoItems,
        splitDisplayName: "이사 가전"
      });
      expect(
        (mockRepo.createInstallmentWithTransactions as jest.Mock).mock.calls[0][0].splitDisplayName
      ).toBe("이사 가전");
      expect(result.split_display_name).toBe("이사 가전");
    });

    it("수정: allocations 배열과 함께 보내면 표시 이름을 교체하고, 이름 없이 배열만 보내면 null로 교체한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        allocations: twoItems,
        splitDisplayName: " 새 이름 "
      });
      expect((mockRepo.updateWithBalances as jest.Mock).mock.calls[0][1]).toMatchObject({
        splitDisplayName: "새 이름",
        categorySplitYn: true
      });

      await service.updateTransaction({ transactionId: 1n, userId: 1n, allocations: twoItems });
      expect((mockRepo.updateWithBalances as jest.Mock).mock.calls[1][1]).toMatchObject({
        splitDisplayName: null
      });
    });

    it("수정: 61자 표시 이름은 TX_011이며 저장하지 않는다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ categorySplitYn: true }));
      await expect(
        service.updateTransaction({
          transactionId: 1n,
          userId: 1n,
          allocations: twoItems,
          splitDisplayName: "가".repeat(61)
        })
      ).rejects.toMatchObject({ code: "TX_011" });
      expect(mockRepo.updateWithBalances).not.toHaveBeenCalled();
    });

    it("수정: allocations: null(나눔 해제)이면 표시 이름도 삭제한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ categorySplitYn: true, splitDisplayName: "마트 장보기" })
      );
      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        categoryId: 1,
        allocations: null,
        splitDisplayName: "무시"
      });
      expect((mockRepo.updateWithBalances as jest.Mock).mock.calls[0][1]).toMatchObject({
        categorySplitYn: false,
        splitDisplayName: null
      });
    });

    it("수정: allocations 없이 표시 이름만 보내면 무시한다(기존 값 유지)", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ categorySplitYn: true, splitDisplayName: "마트 장보기" })
      );
      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        memo: "메모만",
        splitDisplayName: "가".repeat(61)
      });
      expect((mockRepo.updateWithBalances as jest.Mock).mock.calls[0][1]).not.toHaveProperty(
        "splitDisplayName"
      );
    });

    it("할부 재분류: 표시 이름을 항목과 함께 교체하고, 이름이 없으면 null이며, 61자는 TX_011로 교체하지 않는다", async () => {
      (mockRepo.findInstallmentById as jest.Mock).mockResolvedValue(makeInstallment());
      (mockRepo.replaceInstallmentAllocations as jest.Mock).mockResolvedValue(
        makeInstallment({ categorySplitYn: true, categoryId: 5n, splitDisplayName: "이사 가전" })
      );
      const items = [
        { category_id: 5, amount: 600000 },
        { category_id: 1, amount: 300000 }
      ];
      const result = await service.reclassifyInstallment({
        installmentId: 10n,
        userId: 1n,
        allocations: items,
        splitDisplayName: "이사 가전"
      });
      expect((mockRepo.replaceInstallmentAllocations as jest.Mock).mock.calls[0][4]).toBe("이사 가전");
      expect(result.split_display_name).toBe("이사 가전");

      await service.reclassifyInstallment({ installmentId: 10n, userId: 1n, allocations: items });
      expect((mockRepo.replaceInstallmentAllocations as jest.Mock).mock.calls[1][4]).toBeNull();

      (mockRepo.replaceInstallmentAllocations as jest.Mock).mockClear();
      await expect(
        service.reclassifyInstallment({
          installmentId: 10n,
          userId: 1n,
          allocations: items,
          splitDisplayName: "가".repeat(61)
        })
      ).rejects.toMatchObject({ code: "TX_011" });
      expect(mockRepo.replaceInstallmentAllocations).not.toHaveBeenCalled();
    });

    it("할부 재분류 해제: 표시 이름이 삭제된 응답(null)을 돌려준다", async () => {
      (mockRepo.findInstallmentById as jest.Mock).mockResolvedValue(makeInstallment({ splitDisplayName: "이사 가전" }));
      (mockRepo.replaceInstallmentAllocations as jest.Mock).mockResolvedValue(
        makeInstallment({ categoryId: 3n })
      );
      const result = await service.reclassifyInstallment({
        installmentId: 10n,
        userId: 1n,
        allocations: null,
        categoryId: 3,
        splitDisplayName: "무시"
      });
      expect(result.split_display_name).toBeNull();
      expect((mockRepo.replaceInstallmentAllocations as jest.Mock).mock.calls[0]).toEqual([
        10n,
        1n,
        3n,
        null
      ]);
    });

    it("일시불→할부 전환: 표시 이름을 할부로 옮긴다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ categorySplitYn: true, splitDisplayName: "마트 장보기" })
      );
      (mockRepo.findTransactionAllocations as jest.Mock).mockResolvedValue([
        { categoryId: 1n, amount: dec(40000), itemName: null, sortOrder: 1 },
        { categoryId: 4n, amount: dec(20000), itemName: null, sortOrder: 2 }
      ]);
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({
        installment: makeInstallment({ categorySplitYn: true, splitDisplayName: "마트 장보기" }),
        transactions: [makeTx({ transactionId: 201n, installmentSeq: 1, installmentId: 10n })]
      });
      const result = await service.convertToInstallment(1n, 1n, 3);
      expect(
        (mockRepo.createInstallmentWithTransactions as jest.Mock).mock.calls[0][0].splitDisplayName
      ).toBe("마트 장보기");
      expect(result.split_display_name).toBe("마트 장보기");
    });
  });
});
