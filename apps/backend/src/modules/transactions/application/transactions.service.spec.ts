import { Decimal } from "@prisma/client/runtime/library";
import { getTodayInTimezone } from "../../../common/utils/date.util";
import { TransactionsRepository } from "../infrastructure/transactions.repository";
import { TransactionsService } from "./transactions.service";

jest.mock("../../../common/utils/date.util", () => ({
  getTodayInTimezone: jest.fn(() => "2026-06-20")
}));

function makeDecimal(n: number): Decimal {
  return new Decimal(n);
}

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
    amount: makeDecimal(40000),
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
    deletedYn: false,
    syncedAt: new Date("2026-06-20T03:00:00Z"),
    createdAt: new Date("2026-06-20T03:00:00Z"),
    updatedAt: new Date("2026-06-20T03:00:00Z"),
    category: { categoryId: 1n, categoryName: "식비", userId: 1n, iconId: 1n, show: true, isDefault: false, createdAt: new Date(), updatedAt: new Date() },
    cardInstallment: null,
    syncHistories: [],
    ...overrides
  };
}

function makeInstallment(overrides: Record<string, unknown> = {}) {
  return {
    installmentId: 10n,
    userId: 1n,
    cardId: 1n,
    categoryId: 1n,
    originalAmount: makeDecimal(120000),
    installmentMonths: 3,
    purchaseDate: new Date("2026-06-20"),
    memo: null,
    categorySplitYn: false,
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
  create: jest.fn(),
  createWithAccountBalanceUpdate: jest.fn(),
  createInstallmentWithTransactions: jest.fn(),
  findInstallmentTransactions: jest.fn(),
  findTransactionAllocations: jest.fn(),
  findInstallmentAllocations: jest.fn(),
  findMany: jest.fn(),
  count: jest.fn(),
  findRecent: jest.fn(),
  findAccountsByIds: jest.fn(),
  findCardsByIds: jest.fn(),
  findAccountTransactionsForBalance: jest.fn(),
  sumCardExpense: jest.fn(),
  getUserTimezoneSetting: jest.fn(),
  updateWithBalances: jest.fn(),
  softDeleteWithBalance: jest.fn()
} as unknown as TransactionsRepository;

describe("TransactionsService - 카드할부", () => {
  let service: TransactionsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
  });

  describe("createTransaction - 할부 생성", () => {
    const baseCommand = {
      userId: 1n,
      walletType: "CARD" as const,
      walletId: 1n,
      categoryId: 1n,
      transactionType: "EXPENSE" as const,
      amount: 120000,
      transactionDate: "2026-06-20",
      memo: "냉장고 구매",
      installmentMonths: 3
    };

    it("카드 지출 + installmentMonths 전달 시 부모 할부와 월별 거래를 생성한다", async () => {
      const installment = makeInstallment();
      const txs = [
        { ...makeTx({ transactionId: 101n, amount: makeDecimal(40000), installmentSeq: 1, installmentTotalCount: 3, installmentId: 10n }), cardInstallment: installment },
        { ...makeTx({ transactionId: 102n, amount: makeDecimal(40000), transactionDate: new Date("2026-07-20"), installmentSeq: 2, installmentTotalCount: 3, installmentId: 10n }), cardInstallment: installment },
        { ...makeTx({ transactionId: 103n, amount: makeDecimal(40000), transactionDate: new Date("2026-08-20"), installmentSeq: 3, installmentTotalCount: 3, installmentId: 10n }), cardInstallment: installment }
      ];

      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n, categoryName: "식비" });
      (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, cardName: "KB카드", deletedYn: false, useYn: true });
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({ installment, transactions: txs });

      const result = await service.createTransaction(baseCommand);

      expect(mockRepo.createInstallmentWithTransactions).toHaveBeenCalledTimes(1);
      expect(result.installment_id).toBe(10);
      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0]).toMatchObject({ installment_seq: 1, amount: 40000 });
    });

    it("카드 수입 거래는 TX_007 에러를 반환한다", async () => {
      await expect(
        service.createTransaction({ ...baseCommand, transactionType: "INCOME", installmentMonths: undefined })
      ).rejects.toMatchObject({ code: "TX_007" });
    });

    it("미래 날짜 거래는 TX_001 에러를 반환한다", async () => {
      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
      await expect(
        service.createTransaction({ ...baseCommand, transactionDate: "2099-12-31" })
      ).rejects.toMatchObject({ code: "TX_001" });
    });

    it("installmentMonths 없이 카드 지출 등록 시 일반 거래로 생성한다", async () => {
      const tx = makeTx({ transactionId: 200n });
      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
      (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
      (mockRepo.create as jest.Mock).mockResolvedValue(tx);

      const result = await service.createTransaction({ ...baseCommand, installmentMonths: undefined });

      expect(mockRepo.create).toHaveBeenCalledTimes(1);
      expect(mockRepo.createInstallmentWithTransactions).not.toHaveBeenCalled();
      expect(result.transaction_id).toBe(200);
      expect(result.installment_id).toBeUndefined();
    });

    it("존재하지 않는 카드는 TX_004 에러를 반환한다", async () => {
      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
      (mockRepo.findCard as jest.Mock).mockResolvedValue(null);

      await expect(service.createTransaction(baseCommand)).rejects.toMatchObject({ code: "TX_004" });
    });

    it("10000원 3개월 할부 생성 시 1회차 3334원, 2·3회차 3333원으로 분배한다", async () => {
      const installment = makeInstallment({ originalAmount: makeDecimal(10000) });
      const txs = [
        makeTx({ transactionId: 101n, amount: makeDecimal(3334), installmentSeq: 1, installmentTotalCount: 3, installmentId: 10n }),
        makeTx({ transactionId: 102n, amount: makeDecimal(3333), transactionDate: new Date("2026-07-20"), installmentSeq: 2, installmentTotalCount: 3, installmentId: 10n }),
        makeTx({ transactionId: 103n, amount: makeDecimal(3333), transactionDate: new Date("2026-08-20"), installmentSeq: 3, installmentTotalCount: 3, installmentId: 10n })
      ];

      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
      (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({ installment, transactions: txs });

      const result = await service.createTransaction({ ...baseCommand, amount: 10000 });

      expect(result.transactions).toHaveLength(3);
      expect(result.transactions![0].amount).toBe(3334);
      expect(result.transactions![1].amount).toBe(3333);
      expect(result.transactions![2].amount).toBe(3333);
    });

    it("금액이 3개월 할부일 때 나머지는 1회차에 합산한다", async () => {
      const installment = makeInstallment({ originalAmount: makeDecimal(100001) });
      const txs = [
        makeTx({ transactionId: 101n, amount: makeDecimal(33335), installmentSeq: 1, installmentTotalCount: 3, installmentId: 10n }),
        makeTx({ transactionId: 102n, amount: makeDecimal(33333), transactionDate: new Date("2026-07-20"), installmentSeq: 2, installmentTotalCount: 3, installmentId: 10n }),
        makeTx({ transactionId: 103n, amount: makeDecimal(33333), transactionDate: new Date("2026-08-20"), installmentSeq: 3, installmentTotalCount: 3, installmentId: 10n })
      ];

      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
      (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({ installment, transactions: txs });

      const result = await service.createTransaction({ ...baseCommand, amount: 100001 });

      expect(result.transactions![0].amount).toBe(33335);
      expect(result.transactions![1].amount).toBe(33333);
    });
  });

  describe("getTransaction - 할부 상세 조회", () => {
    it("할부 회차 거래 조회 시 installment_info를 반환한다", async () => {
      const installment = makeInstallment();
      const tx = makeTx({
        transactionId: 101n,
        installmentId: 10n,
        installmentSeq: 1,
        installmentTotalCount: 3,
        cardInstallment: installment
      });

      const pastDate = new Date("2026-06-20");
      const future1 = new Date("2026-07-20");
      const future2 = new Date("2026-08-20");

      const installmentTxs = [
        { transactionId: 101n, installmentSeq: 1, amount: makeDecimal(40000), transactionDate: pastDate, deletedYn: false },
        { transactionId: 102n, installmentSeq: 2, amount: makeDecimal(40000), transactionDate: future1, deletedYn: false },
        { transactionId: 103n, installmentSeq: 3, amount: makeDecimal(40000), transactionDate: future2, deletedYn: false }
      ];

      (mockRepo.findById as jest.Mock).mockResolvedValue(tx);
      (mockRepo.findInstallmentTransactions as jest.Mock).mockResolvedValue(installmentTxs);
      (mockRepo.findCardsByIds as jest.Mock).mockResolvedValue([{ cardId: 1n, cardName: "KB카드", deletedYn: false, useYn: true }]);
      (mockRepo.findAccountsByIds as jest.Mock).mockResolvedValue([]);

      const result = await service.getTransaction(101n, 1n);

      expect(result.installment_id).toBe(10);
      expect(result.installment_info).toBeDefined();
      expect(result.installment_info!.original_amount).toBe(120000);
      // today="2026-06-20" 기준: pastDate(06-20)만 current, future1·2는 remaining
      expect(result.installment_info!.current_total_amount).toBe(40000);
      expect(result.installment_info!.installment_months).toBe(3);
      expect(result.installment_info!.installment_items).toHaveLength(3);
      expect(result.installment_info!.installment_items[0]).toMatchObject({
        transaction_id: 101,
        installment_seq: 1,
        amount: 40000
      });
    });

    it("remaining_amount는 오늘 이후 회차 합계로 계산된다", async () => {
      const installment = makeInstallment();
      const tx = makeTx({ transactionId: 101n, installmentId: 10n, installmentSeq: 1, installmentTotalCount: 3, cardInstallment: installment });

      // getTodayInTimezone이 "2026-06-20"으로 고정되므로 하드코딩 날짜 사용 (타임존 오차 방지)
      const yesterday = new Date("2026-06-19");
      const tomorrow = new Date("2026-06-21");
      const dayAfterTomorrow = new Date("2026-06-22");

      const installmentTxs = [
        { transactionId: 100n, installmentSeq: 1, amount: makeDecimal(30000), transactionDate: yesterday, deletedYn: false },
        { transactionId: 101n, installmentSeq: 2, amount: makeDecimal(35000), transactionDate: tomorrow, deletedYn: false },
        { transactionId: 102n, installmentSeq: 3, amount: makeDecimal(35000), transactionDate: dayAfterTomorrow, deletedYn: false }
      ];

      (mockRepo.findById as jest.Mock).mockResolvedValue(tx);
      (mockRepo.findInstallmentTransactions as jest.Mock).mockResolvedValue(installmentTxs);
      (mockRepo.findCardsByIds as jest.Mock).mockResolvedValue([{ cardId: 1n, cardName: "KB카드", deletedYn: false, useYn: true }]);
      (mockRepo.findAccountsByIds as jest.Mock).mockResolvedValue([]);

      const result = await service.getTransaction(101n, 1n);

      // today="2026-06-20" 기준: yesterday(06-19)만 current, tomorrow·dayAfterTomorrow는 remaining
      expect(result.installment_info!.current_total_amount).toBe(30000);
      expect(result.installment_info!.remaining_amount).toBe(70000);
    });

    it("일반 거래 조회 시 installment_info는 undefined다", async () => {
      const tx = makeTx({ transactionId: 200n });
      (mockRepo.findById as jest.Mock).mockResolvedValue(tx);
      (mockRepo.findCardsByIds as jest.Mock).mockResolvedValue([{ cardId: 1n, cardName: "KB카드", deletedYn: false, useYn: true }]);
      (mockRepo.findAccountsByIds as jest.Mock).mockResolvedValue([]);

      const result = await service.getTransaction(200n, 1n);

      expect(result.installment_id).toBeUndefined();
      expect(result.installment_info).toBeUndefined();
      expect(mockRepo.findInstallmentTransactions).not.toHaveBeenCalled();
    });

    it("존재하지 않는 거래 조회 시 TX_005 에러를 반환한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(null);

      await expect(service.getTransaction(999n, 1n)).rejects.toMatchObject({ code: "TX_005" });
    });
  });

  describe("createInstallmentWithTransactions - repository 동작 검증", () => {
    it("할부 생성 시 repository에 올바른 input이 전달된다", async () => {
      const installment = makeInstallment();
      const txs = [
        makeTx({ transactionId: 101n, installmentSeq: 1, installmentTotalCount: 3, installmentId: 10n }),
        makeTx({ transactionId: 102n, transactionDate: new Date("2026-07-20"), installmentSeq: 2, installmentTotalCount: 3, installmentId: 10n }),
        makeTx({ transactionId: 103n, transactionDate: new Date("2026-08-20"), installmentSeq: 3, installmentTotalCount: 3, installmentId: 10n })
      ];

      (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n });
      (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
      (mockRepo.createInstallmentWithTransactions as jest.Mock).mockResolvedValue({ installment, transactions: txs });

      await service.createTransaction({
        userId: 1n,
        walletType: "CARD",
        walletId: 1n,
        categoryId: 2n,
        transactionType: "EXPENSE",
        amount: 120000,
        transactionDate: "2026-06-20",
        memo: "냉장고 구매",
        installmentMonths: 3
      });

      const callArg = (mockRepo.createInstallmentWithTransactions as jest.Mock).mock.calls[0][0];
      expect(callArg.userId).toBe(1n);
      expect(callArg.cardId).toBe(1n);
      expect(callArg.categoryId).toBe(2n);
      expect(callArg.originalAmount).toBe(120000);
      expect(callArg.installmentMonths).toBe(3);
      expect(callArg.purchaseDate).toEqual(new Date("2026-06-20"));
    });
  });
});

describe("TransactionsService - 계좌이동 정합성 가드 (#389 후속)", () => {
  let service: TransactionsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
  });

  describe("updateTransaction", () => {
    it("transferGroupId가 있는 거래는 TRANSFER_005 에러로 거부하고 실제 수정은 수행하지 않는다", async () => {
      const linkedTx = makeTx({
        transactionId: 1n,
        walletType: "ACCOUNT",
        transactionType: "EXPENSE",
        transferGroupId: "transfer-group-1"
      });
      (mockRepo.findById as jest.Mock).mockResolvedValue(linkedTx);

      await expect(
        service.updateTransaction({ transactionId: 1n, userId: 1n, amount: 5000 })
      ).rejects.toMatchObject({ code: "TRANSFER_005" });

      expect(mockRepo.findOwnedAccount).not.toHaveBeenCalled();
      expect(mockRepo.findOwnedCard).not.toHaveBeenCalled();
      expect(mockRepo.updateWithBalances).not.toHaveBeenCalled();
    });

    it("transferGroupId가 없는 일반 거래는 기존과 동일하게 수정된다 (회귀 방지)", async () => {
      const normalTx = makeTx({
        transactionId: 2n,
        walletType: "CARD",
        transactionType: "EXPENSE",
        amount: makeDecimal(40000),
        transferGroupId: null
      });
      (mockRepo.findById as jest.Mock).mockResolvedValue(normalTx);
      (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
      (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(
        makeTx({ transactionId: 2n, walletType: "CARD", transactionType: "EXPENSE", amount: makeDecimal(50000) })
      );

      const result = await service.updateTransaction({ transactionId: 2n, userId: 1n, amount: 50000 });

      expect(mockRepo.updateWithBalances).toHaveBeenCalledTimes(1);
      expect(result.amount).toBe(50000);
    });
  });

  describe("deleteTransaction", () => {
    it("transferGroupId가 있는 거래는 TRANSFER_005 에러로 거부하고 실제 삭제는 수행하지 않는다", async () => {
      const linkedTx = makeTx({
        transactionId: 3n,
        walletType: "ACCOUNT",
        transactionType: "INCOME",
        transferGroupId: "transfer-group-2"
      });
      (mockRepo.findById as jest.Mock).mockResolvedValue(linkedTx);

      await expect(service.deleteTransaction(3n, 1n)).rejects.toMatchObject({ code: "TRANSFER_005" });

      expect(mockRepo.softDeleteWithBalance).not.toHaveBeenCalled();
    });

    it("transferGroupId가 없는 일반 거래는 기존과 동일하게 삭제된다 (회귀 방지)", async () => {
      const normalTx = makeTx({
        transactionId: 4n,
        walletType: "CARD",
        transactionType: "EXPENSE",
        transferGroupId: null
      });
      (mockRepo.findById as jest.Mock).mockResolvedValue(normalTx);
      (mockRepo.softDeleteWithBalance as jest.Mock).mockResolvedValue(
        makeTx({ transactionId: 4n, deletedYn: true })
      );

      const result = await service.deleteTransaction(4n, 1n);

      expect(mockRepo.softDeleteWithBalance).toHaveBeenCalledTimes(1);
      expect(result.deleted_yn).toBe(true);
    });
  });
});

describe("TransactionsService - n월 현금 동일 사용 (next_month_cash_yn, #426)", () => {
  let service: TransactionsService;
  const account = {
    accountId: 1n,
    deletedYn: false,
    useYn: true,
    initialBalance: makeDecimal(1000000),
    allowNegativeBalance: false,
    negativeBalanceLimit: makeDecimal(0)
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
    (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n, categoryName: "식비" });
    (mockRepo.findAccount as jest.Mock).mockResolvedValue(account);
    (mockRepo.findOwnedAccount as jest.Mock).mockResolvedValue(account);
    (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
    (mockRepo.findOwnedCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
    (mockRepo.findAccountTransactionsForBalance as jest.Mock).mockResolvedValue([]);
  });

  describe("createTransaction", () => {
    const accountExpense = {
      userId: 1n,
      walletType: "ACCOUNT" as const,
      walletId: 1n,
      categoryId: 1n,
      transactionType: "EXPENSE" as const,
      amount: 30000,
      transactionDate: "2026-06-15"
    };

    beforeEach(() => {
      (mockRepo.createWithAccountBalanceUpdate as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT" })
      );
      (mockRepo.create as jest.Mock).mockResolvedValue(makeTx());
    });

    it("계좌 지출에 체크하면 true로 저장한다", async () => {
      await service.createTransaction({ ...accountExpense, nextMonthCashYn: true });

      expect(mockRepo.createWithAccountBalanceUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ nextMonthCashYn: true }),
        1n,
        -30000
      );
    });

    it("미전달 시 false로 저장한다", async () => {
      await service.createTransaction(accountExpense);

      expect(mockRepo.createWithAccountBalanceUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ nextMonthCashYn: false }),
        1n,
        -30000
      );
    });

    it("계좌 수입은 체크 값이 와도 false로 저장한다", async () => {
      await service.createTransaction({
        ...accountExpense,
        transactionType: "INCOME",
        nextMonthCashYn: true
      });

      expect(mockRepo.createWithAccountBalanceUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ nextMonthCashYn: false }),
        1n,
        30000
      );
    });

    it("카드 지출은 체크 값이 와도 저장 입력에 포함하지 않는다(DB 기본값 false)", async () => {
      await service.createTransaction({ ...accountExpense, walletType: "CARD", nextMonthCashYn: true });

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.not.objectContaining({ nextMonthCashYn: true })
      );
    });
  });

  describe("updateTransaction", () => {
    function mockUpdated() {
      (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT", transactionType: "EXPENSE" })
      );
    }

    it("계좌 지출에서 체크 값을 전달하면 그 값으로 수정한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT", transactionType: "EXPENSE" })
      );
      mockUpdated();

      await service.updateTransaction({ transactionId: 1n, userId: 1n, nextMonthCashYn: true });

      expect(mockRepo.updateWithBalances).toHaveBeenCalledWith(
        1n,
        expect.objectContaining({ nextMonthCashYn: true }),
        expect.any(Array)
      );
    });

    it("체크 값 미전달 시 기존 값을 건드리지 않는다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT", transactionType: "EXPENSE", nextMonthCashYn: true })
      );
      mockUpdated();

      await service.updateTransaction({ transactionId: 1n, userId: 1n, amount: 20000 });

      const [, updateData] = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
      expect(updateData).not.toHaveProperty("nextMonthCashYn");
    });

    it("체크된 계좌 지출을 카드로 바꾸면 false로 초기화한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT", transactionType: "EXPENSE", nextMonthCashYn: true })
      );
      mockUpdated();

      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        walletType: "CARD",
        walletId: 1
      });

      expect(mockRepo.updateWithBalances).toHaveBeenCalledWith(
        1n,
        expect.objectContaining({ nextMonthCashYn: false }),
        expect.any(Array)
      );
    });

    it("체크된 계좌 지출을 수입으로 바꾸면 체크 값을 true로 보내도 false로 초기화한다", async () => {
      (mockRepo.findById as jest.Mock).mockResolvedValue(
        makeTx({ walletType: "ACCOUNT", transactionType: "EXPENSE", nextMonthCashYn: true })
      );
      mockUpdated();

      await service.updateTransaction({
        transactionId: 1n,
        userId: 1n,
        transactionType: "INCOME",
        nextMonthCashYn: true
      });

      expect(mockRepo.updateWithBalances).toHaveBeenCalledWith(
        1n,
        expect.objectContaining({ nextMonthCashYn: false }),
        expect.any(Array)
      );
    });
  });
});

describe("TransactionsService - 고정지출 (fixed_expense_yn, #443)", () => {
  let service: TransactionsService;
  const cardExpense = {
    userId: 1n,
    walletType: "CARD" as const,
    walletId: 1n,
    categoryId: 1n,
    transactionType: "EXPENSE" as const,
    amount: 13500,
    transactionDate: "2026-06-15"
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
    (mockRepo.findCategory as jest.Mock).mockResolvedValue({ categoryId: 1n, categoryName: "구독" });
    (mockRepo.findCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
    (mockRepo.findOwnedCard as jest.Mock).mockResolvedValue({ cardId: 1n, useYn: true, deletedYn: false });
    const account = {
      accountId: 1n,
      deletedYn: false,
      useYn: true,
      initialBalance: makeDecimal(1000000),
      allowNegativeBalance: false,
      negativeBalanceLimit: makeDecimal(0)
    };
    (mockRepo.findAccount as jest.Mock).mockResolvedValue(account);
    (mockRepo.findOwnedAccount as jest.Mock).mockResolvedValue(account);
    (mockRepo.findAccountTransactionsForBalance as jest.Mock).mockResolvedValue([]);
    (mockRepo.create as jest.Mock).mockResolvedValue(makeTx());
    (mockRepo.updateWithBalances as jest.Mock).mockResolvedValue(makeTx());
  });

  it("카드 일시불 지출에 체크하면 true로 저장한다", async () => {
    await service.createTransaction({ ...cardExpense, fixedExpenseYn: true });

    expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({ fixedExpenseYn: true }));
  });

  it("미전달 시 false로 저장한다", async () => {
    await service.createTransaction(cardExpense);

    expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({ fixedExpenseYn: false }));
  });

  it("카드 일시불 지출에서 체크 값을 전달하면 그 값으로 수정한다", async () => {
    (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());

    await service.updateTransaction({ transactionId: 1n, userId: 1n, fixedExpenseYn: true });

    expect(mockRepo.updateWithBalances).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ fixedExpenseYn: true }),
      expect.any(Array)
    );
  });

  it("할부 회차 거래는 체크 값이 와도 저장하지 않는다", async () => {
    (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ installmentId: 10n, installmentSeq: 1 }));

    await service.updateTransaction({ transactionId: 1n, userId: 1n, fixedExpenseYn: true });

    const [, updateData] = (mockRepo.updateWithBalances as jest.Mock).mock.calls[0];
    expect(updateData).not.toHaveProperty("fixedExpenseYn");
  });

  it("체크된 카드 지출을 계좌로 바꾸면 false로 초기화한다", async () => {
    (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx({ fixedExpenseYn: true }));

    await service.updateTransaction({
      transactionId: 1n,
      userId: 1n,
      walletType: "ACCOUNT",
      walletId: 1,
      fixedExpenseYn: true
    });

    expect(mockRepo.updateWithBalances).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ fixedExpenseYn: false }),
      expect.any(Array)
    );
  });
});

describe("TransactionsService.getTransactions - 미래 날짜 거래 제외 (#443)", () => {
  let service: TransactionsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
    (mockRepo.findMany as jest.Mock).mockResolvedValue([]);
    (mockRepo.count as jest.Mock).mockResolvedValue(0);
    (mockRepo.sumCardExpense as jest.Mock).mockResolvedValue(0);
    (mockRepo.findAccountsByIds as jest.Mock).mockResolvedValue([]);
    (mockRepo.findCardsByIds as jest.Mock).mockResolvedValue([]);
  });

  const command = {
    userId: 1n,
    startDate: "2026-06-01",
    endDate: "2026-06-30",
    walletType: "CARD",
    walletId: 3,
    page: 1,
    limit: 20,
    sort: "transaction_date_desc"
  };

  // getTodayInTimezone은 이 파일 상단에서 "2026-06-20"으로 고정된다.
  const visibleUntil = new Date("2026-06-20T00:00:00.000Z");

  it("사용자 설정 timezone 기준 오늘을 목록·건수·카드 기간 사용액에 같은 기준으로 전달한다", async () => {
    (mockRepo.getUserTimezoneSetting as jest.Mock).mockResolvedValue("Asia/Seoul");

    await service.getTransactions(command);

    expect(mockRepo.getUserTimezoneSetting).toHaveBeenCalledWith(1n);
    expect(getTodayInTimezone).toHaveBeenCalledWith("Asia/Seoul");
    expect((mockRepo.findMany as jest.Mock).mock.calls[0][0].visibleUntil).toEqual(visibleUntil);
    expect((mockRepo.count as jest.Mock).mock.calls[0][0].visibleUntil).toEqual(visibleUntil);
    expect(mockRepo.sumCardExpense).toHaveBeenCalledWith(
      1n,
      3n,
      new Date("2026-06-01"),
      new Date("2026-06-30"),
      visibleUntil
    );
  });

  it.each([null, "Mars/Base"])(
    "timezone 설정이 %p이면 기본값(Asia/Seoul) 기준 오늘을 사용한다",
    async (setting) => {
      (mockRepo.getUserTimezoneSetting as jest.Mock).mockResolvedValue(setting);

      await service.getTransactions(command);

      expect(getTodayInTimezone).toHaveBeenCalledWith("Asia/Seoul");
      expect((mockRepo.findMany as jest.Mock).mock.calls[0][0].visibleUntil).toEqual(visibleUntil);
    }
  );
});

describe("TransactionsService - 나눠 등록 항목 조회 (#461)", () => {
  let service: TransactionsService;
  const record = (categoryId: bigint, name: string, amount: number, sortOrder: number, itemName: string | null = null) => ({
    categoryId,
    categoryName: name,
    iconId: categoryId + 100n,
    amount: makeDecimal(amount),
    itemName,
    sortOrder
  });

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TransactionsService(mockRepo);
    (mockRepo.findCardsByIds as jest.Mock).mockResolvedValue([
      { cardId: 1n, cardName: "KB카드", deletedYn: false, useYn: true }
    ]);
    (mockRepo.findAccountsByIds as jest.Mock).mockResolvedValue([]);
  });

  it("나누지 않은 거래는 category_split_yn=false와 빈 allocations를 반환하고 항목을 조회하지 않는다", async () => {
    (mockRepo.findById as jest.Mock).mockResolvedValue(makeTx());

    const result = await service.getTransaction(1n, 1n);

    expect(result.category_split_yn).toBe(false);
    expect(result.allocations).toEqual([]);
    expect(mockRepo.findTransactionAllocations).not.toHaveBeenCalled();
    expect(mockRepo.findInstallmentAllocations).not.toHaveBeenCalled();
  });

  it("나눈 일시불 상세는 결제 총액과 항목 목록(순서·품목명 포함)을 함께 반환한다", async () => {
    (mockRepo.findById as jest.Mock).mockResolvedValue(
      makeTx({ transactionId: 5n, amount: makeDecimal(60000), categorySplitYn: true })
    );
    (mockRepo.findTransactionAllocations as jest.Mock).mockResolvedValue([
      record(1n, "식비", 32000, 1, "식재료"),
      record(2n, "생활비", 18000, 2),
      record(3n, "뷰티", 10000, 3, "화장품")
    ]);

    const result = await service.getTransaction(5n, 1n);

    expect(mockRepo.findTransactionAllocations).toHaveBeenCalledWith(5n, 1n);
    expect(result.amount).toBe(60000);
    expect(result.category_split_yn).toBe(true);
    expect(result.allocations).toEqual([
      { category_id: 1, category_name: "식비", icon_id: 101, amount: 32000, item_name: "식재료", sort_order: 1 },
      { category_id: 2, category_name: "생활비", icon_id: 102, amount: 18000, item_name: null, sort_order: 2 },
      { category_id: 3, category_name: "뷰티", icon_id: 103, amount: 10000, item_name: "화장품", sort_order: 3 }
    ]);
    expect(result.allocations.reduce((sum, a) => sum + a.amount, 0)).toBe(result.amount);
  });

  it("나눈 할부의 회차 거래 상세는 소속 할부의 나눔 여부와 항목을 반환하고 회차 금액은 그대로이다", async () => {
    const installment = makeInstallment({ categorySplitYn: true, originalAmount: makeDecimal(900000) });
    (mockRepo.findById as jest.Mock).mockResolvedValue(
      makeTx({
        transactionId: 101n,
        amount: makeDecimal(300000),
        installmentId: 10n,
        installmentSeq: 1,
        installmentTotalCount: 3,
        cardInstallment: installment
      })
    );
    (mockRepo.findInstallmentTransactions as jest.Mock).mockResolvedValue([
      { transactionId: 101n, installmentSeq: 1, amount: makeDecimal(300000), interest: 0, transactionDate: new Date("2026-06-20") }
    ]);
    (mockRepo.findInstallmentAllocations as jest.Mock).mockResolvedValue([
      record(4n, "전자제품", 600000, 1),
      record(2n, "생활비", 300000, 2)
    ]);

    const result = await service.getTransaction(101n, 1n);

    expect(mockRepo.findInstallmentAllocations).toHaveBeenCalledWith(10n, 1n);
    expect(mockRepo.findTransactionAllocations).not.toHaveBeenCalled();
    expect(result.category_split_yn).toBe(true);
    expect(result.amount).toBe(300000);
    expect(result.installment_info!.original_amount).toBe(900000);
    expect(result.allocations.map((a) => a.amount)).toEqual([600000, 300000]);
  });

  it("목록 항목은 category_split_yn만 포함하고 allocations는 포함하지 않는다", async () => {
    const splitInstallment = makeInstallment({ categorySplitYn: true });
    (mockRepo.findMany as jest.Mock).mockResolvedValue([
      makeTx({ transactionId: 1n, categorySplitYn: true }),
      makeTx({ transactionId: 2n }),
      makeTx({ transactionId: 3n, installmentId: 10n, installmentSeq: 1, cardInstallment: splitInstallment })
    ]);
    (mockRepo.count as jest.Mock).mockResolvedValue(3);
    (mockRepo.getUserTimezoneSetting as jest.Mock).mockResolvedValue(null);

    const result = await service.getTransactions({ userId: 1n, page: 1, limit: 20, sort: "transaction_date_desc" });

    expect(result.items.map((i) => i.category_split_yn)).toEqual([true, false, true]);
    expect(result.items[0]).not.toHaveProperty("allocations");
    expect(mockRepo.findTransactionAllocations).not.toHaveBeenCalled();
    // 나눈 결제도 목록에서는 결제 1건 1행이다.
    expect(result.total_count).toBe(3);
  });
});
