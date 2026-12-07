import { Prisma } from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";
import { TransactionsRepository } from "./transactions.repository";

// 미래 날짜 거래 제외(#443): 오늘 이후 날짜의 할부가 아닌 거래만 빠지고 할부 회차는 남아야 한다.
describe("TransactionsRepository - 미래 날짜 거래 제외 (#443)", () => {
  const visibleUntil = new Date("2026-10-25T00:00:00.000Z");
  const visibleFilter = {
    OR: [{ transactionDate: { lte: visibleUntil } }, { installmentId: { not: null } }]
  };

  let prisma: {
    transaction: { findMany: jest.Mock; count: jest.Mock; aggregate: jest.Mock };
  };
  let repository: TransactionsRepository;

  beforeEach(() => {
    prisma = {
      transaction: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } })
      }
    };
    repository = new TransactionsRepository(prisma as unknown as PrismaService);
  });

  function whereOf(mock: jest.Mock): Prisma.TransactionWhereInput {
    return mock.mock.calls[0][0].where;
  }

  it("목록·건수 조회는 오늘까지의 거래 또는 할부 회차만 조회한다", async () => {
    const condition = {
      userId: 1n,
      startDate: new Date("2026-10-01"),
      endDate: new Date("2026-10-31"),
      visibleUntil
    };

    await repository.findMany(condition, 1, 20, [{ transactionDate: "desc" }]);
    await repository.count(condition);

    for (const mock of [prisma.transaction.findMany, prisma.transaction.count]) {
      const where = whereOf(mock);
      expect(where.AND).toEqual([visibleFilter]);
      // 기간 조건은 그대로 유지된다(end_date가 오늘 이후여도 위 조건으로 걸러진다).
      expect(where.transactionDate).toEqual({
        gte: new Date("2026-10-01"),
        lte: new Date("2026-10-31")
      });
    }
  });

  it("키워드 조건과 지갑 다중 선택(OR)이 있어도 미래 날짜 조건과 함께 적용된다", async () => {
    await repository.count({
      userId: 1n,
      keyword: "넷플릭스",
      walletRefs: [
        { walletType: "CARD", walletId: 1n },
        { walletType: "CARD", walletId: 2n }
      ],
      visibleUntil
    });

    const where = whereOf(prisma.transaction.count);
    expect(where.AND).toHaveLength(2);
    expect((where.AND as Prisma.TransactionWhereInput[])[1]).toEqual(visibleFilter);
    expect((where.AND as Prisma.TransactionWhereInput[])[0]).toHaveProperty("OR");
    expect(where.OR).toEqual([
      { walletType: "CARD", walletId: 1n },
      { walletType: "CARD", walletId: 2n }
    ]);
  });

  it("visibleUntil이 없으면 기존 조회 조건을 바꾸지 않는다", async () => {
    await repository.count({ userId: 1n });

    expect(whereOf(prisma.transaction.count)).not.toHaveProperty("AND");
  });

  it("카드 기간 사용액도 같은 기준으로 미래 날짜의 할부가 아닌 거래를 제외한다", async () => {
    await repository.sumCardExpense(
      1n,
      3n,
      new Date("2026-10-01"),
      new Date("2026-10-31"),
      visibleUntil
    );

    const where = whereOf(prisma.transaction.aggregate);
    expect(where).toMatchObject({
      userId: 1n,
      walletType: "CARD",
      walletId: 3n,
      transactionType: "EXPENSE",
      deletedYn: false,
      ...visibleFilter
    });
  });
});

// 카드 결제 나눠 등록(#461): 항목 조회는 sort_order 순서로 반환하고, 숨김 카테고리 항목도 그대로 조회한다.
describe("TransactionsRepository - 나눠 등록 항목 조회 (#461)", () => {
  let prisma: {
    transactionItem: { findMany: jest.Mock };
    cardInstallmentItem: { findMany: jest.Mock };
  };
  let repository: TransactionsRepository;

  const row = (categoryId: bigint, sortOrder: number) => ({
    categoryId,
    amount: new Prisma.Decimal(1000 * sortOrder),
    itemName: sortOrder === 1 ? "품목" : null,
    sortOrder,
    category: { categoryName: `카테고리${categoryId}`, iconId: categoryId + 10n }
  });

  beforeEach(() => {
    prisma = {
      transactionItem: { findMany: jest.fn().mockResolvedValue([row(1n, 1), row(2n, 2)]) },
      cardInstallmentItem: { findMany: jest.fn().mockResolvedValue([row(4n, 1)]) }
    };
    repository = new TransactionsRepository(prisma as unknown as PrismaService);
  });

  it("일시불 항목은 소유자·결제 ID로 sort_order 오름차순 조회하고 카테고리 show 조건을 두지 않는다", async () => {
    const result = await repository.findTransactionAllocations(5n, 1n);

    expect(prisma.transactionItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { transactionId: 5n, userId: 1n },
        orderBy: { sortOrder: "asc" }
      })
    );
    expect(result).toEqual([
      expect.objectContaining({
        categoryId: 1n,
        categoryName: "카테고리1",
        iconId: 11n,
        itemName: "품목",
        sortOrder: 1
      }),
      expect.objectContaining({ categoryId: 2n, sortOrder: 2, itemName: null })
    ]);
    expect(result[1].amount.toNumber()).toBe(2000);
  });

  it("할부 항목은 할부 ID로 조회한다", async () => {
    const result = await repository.findInstallmentAllocations(10n, 1n);

    expect(prisma.cardInstallmentItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { installmentId: 10n, userId: 1n },
        orderBy: { sortOrder: "asc" }
      })
    );
    expect(result).toHaveLength(1);
    expect(result[0].categoryId).toBe(4n);
  });
});

// 나눠 등록 쓰기(#461): 결제·항목은 한 트랜잭션, 할부 재분류는 행 잠금 후 전체 교체.
describe("TransactionsRepository - 나눠 등록 쓰기 (#461)", () => {
  const items = [
    { categoryId: 5n, amount: 600000, itemName: "냉장고" },
    { categoryId: 1n, amount: 300000, itemName: null }
  ];
  const callOrder: string[] = [];

  function makeTx() {
    const record = (name: string, result: unknown = {}) =>
      jest.fn().mockImplementation(() => {
        callOrder.push(name);
        return Promise.resolve(result);
      });
    return {
      $queryRaw: record("lock"),
      transactionItem: { deleteMany: record("txItem.deleteMany"), createMany: record("txItem.createMany") },
      cardInstallmentItem: {
        deleteMany: record("instItem.deleteMany"),
        createMany: record("instItem.createMany")
      },
      transaction: {
        updateMany: record("transaction.updateMany"),
        update: record("transaction.update", { transactionId: 1n })
      },
      cardInstallment: {
        update: record("installment.update", { installmentId: 10n })
      }
    };
  }

  let tx: ReturnType<typeof makeTx>;
  let prisma: Record<string, unknown>;
  let repository: TransactionsRepository;

  beforeEach(() => {
    callOrder.length = 0;
    tx = makeTx();
    prisma = {
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
      category: { findMany: jest.fn() },
      cardInstallment: { findFirst: jest.fn() },
      transaction: { create: jest.fn().mockResolvedValue({ transactionId: 1n }) },
      cardFixedExpenseOccurrence: { findUnique: jest.fn() }
    };
    repository = new TransactionsRepository(prisma as unknown as PrismaService);
  });

  it("findAllocationCategories: 기본 카테고리는 사용자별 설정(show)을, 사용자 카테고리는 카테고리 값을 표시 여부로 쓴다", async () => {
    (prisma.category as { findMany: jest.Mock }).findMany.mockResolvedValue([
      { categoryId: 1n, show: true, isDefault: true, categoryUserSettings: [{ show: false }] },
      { categoryId: 2n, show: true, isDefault: true, categoryUserSettings: [] },
      { categoryId: 3n, show: false, isDefault: false, categoryUserSettings: [] }
    ]);

    const result = await repository.findAllocationCategories([1n, 2n, 3n], 7n);

    expect(result).toEqual([
      { categoryId: 1n, show: false },
      { categoryId: 2n, show: true },
      { categoryId: 3n, show: false }
    ]);
    expect((prisma.category as { findMany: jest.Mock }).findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { categoryId: { in: [1n, 2n, 3n] }, OR: [{ isDefault: true }, { userId: 7n }] }
      })
    );
  });

  it("create: allocations가 있으면 항목을 같은 create 호출의 중첩 쓰기로 저장하고 category_split_yn=true로 둔다", async () => {
    await repository.create({
      userId: 1n,
      categoryId: 5n,
      walletId: 1n,
      transactionType: "EXPENSE",
      walletType: "CARD",
      amount: 900000,
      transactionDate: new Date("2026-06-20"),
      allocations: items
    });

    const data = (prisma.transaction as { create: jest.Mock }).create.mock.calls[0][0].data;
    expect(data.categorySplitYn).toBe(true);
    expect(data.transactionItems.createMany.data).toEqual([
      { userId: 1n, categoryId: 5n, amount: 600000, itemName: "냉장고", sortOrder: 1 },
      { userId: 1n, categoryId: 1n, amount: 300000, itemName: null, sortOrder: 2 }
    ]);
  });

  it("create: allocations와 함께 표시 이름을 저장하고(없으면 null) 항목이 없으면 표시 이름도 저장하지 않는다", async () => {
    const base = {
      userId: 1n,
      categoryId: 5n,
      walletId: 1n,
      transactionType: "EXPENSE" as const,
      walletType: "CARD" as const,
      amount: 900000,
      transactionDate: new Date("2026-06-20")
    };
    await repository.create({ ...base, allocations: items, splitDisplayName: "이사 가전" });
    await repository.create({ ...base, allocations: items });
    await repository.create({ ...base, splitDisplayName: "무시" });
    const calls = (prisma.transaction as { create: jest.Mock }).create.mock.calls;
    expect(calls[calls.length - 3][0].data.splitDisplayName).toBe("이사 가전");
    expect(calls[calls.length - 2][0].data.splitDisplayName).toBeNull();
    expect(calls[calls.length - 1][0].data).not.toHaveProperty("splitDisplayName");
  });

  it("create: allocations가 없으면 항목 필드를 보내지 않는다", async () => {
    await repository.create({
      userId: 1n,
      categoryId: 1n,
      walletId: 1n,
      transactionType: "EXPENSE",
      walletType: "CARD",
      amount: 1000,
      transactionDate: new Date("2026-06-20")
    });
    const data = (prisma.transaction as { create: jest.Mock }).create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("categorySplitYn");
    expect(data).not.toHaveProperty("transactionItems");
  });

  it("updateWithBalances: allocationChange가 있으면 같은 트랜잭션에서 항목을 전체 교체한다", async () => {
    await repository.updateWithBalances(1n, { memo: "x" }, [], { userId: 1n, items });

    expect(callOrder).toEqual(["transaction.update", "txItem.deleteMany", "txItem.createMany"]);
    expect(tx.transactionItem.createMany).toHaveBeenCalledWith({
      data: [
        { transactionId: 1n, userId: 1n, categoryId: 5n, amount: 600000, itemName: "냉장고", sortOrder: 1 },
        { transactionId: 1n, userId: 1n, categoryId: 1n, amount: 300000, itemName: null, sortOrder: 2 }
      ]
    });
  });

  it("updateWithBalances: items가 null이면 항목만 지운다(나눔 해제)", async () => {
    await repository.updateWithBalances(1n, {}, [], { userId: 1n, items: null });
    expect(callOrder).toEqual(["transaction.update", "txItem.deleteMany"]);
  });

  it("updateWithBalances: allocationChange가 없으면 항목을 건드리지 않는다", async () => {
    await repository.updateWithBalances(1n, {}, []);
    expect(callOrder).toEqual(["transaction.update"]);
  });

  it("replaceInstallmentAllocations: 할부 행 잠금 → 항목 교체 → 회차 카테고리·할부 갱신 순으로 한 트랜잭션에서 처리하고 회차 금액·날짜는 건드리지 않는다", async () => {
    await repository.replaceInstallmentAllocations(10n, 1n, 5n, items);

    expect(callOrder).toEqual([
      "lock",
      "instItem.deleteMany",
      "instItem.createMany",
      "transaction.updateMany",
      "installment.update"
    ]);
    expect(tx.transaction.updateMany).toHaveBeenCalledWith({
      where: { installmentId: 10n, deletedYn: false },
      data: { categoryId: 5n }
    });
    expect(tx.cardInstallment.update).toHaveBeenCalledWith({
      where: { installmentId: 10n },
      data: { categoryId: 5n, categorySplitYn: true, splitDisplayName: null }
    });
  });

  it("replaceInstallmentAllocations: 표시 이름을 함께 저장하고, 해제(items=null)이면 표시 이름을 지운다", async () => {
    await repository.replaceInstallmentAllocations(10n, 1n, 5n, items, "이사 가전");
    expect(tx.cardInstallment.update).toHaveBeenLastCalledWith({
      where: { installmentId: 10n },
      data: { categoryId: 5n, categorySplitYn: true, splitDisplayName: "이사 가전" }
    });

    await repository.replaceInstallmentAllocations(10n, 1n, 3n, null, "무시");
    expect(tx.cardInstallment.update).toHaveBeenLastCalledWith({
      where: { installmentId: 10n },
      data: { categoryId: 3n, categorySplitYn: false, splitDisplayName: null }
    });
  });

  it("replaceInstallmentAllocations: items가 null이면 항목을 지우고 category_split_yn=false로 되돌린다", async () => {
    await repository.replaceInstallmentAllocations(10n, 1n, 3n, null);

    expect(tx.cardInstallmentItem.createMany).not.toHaveBeenCalled();
    expect(tx.cardInstallment.update).toHaveBeenCalledWith({
      where: { installmentId: 10n },
      data: { categoryId: 3n, categorySplitYn: false, splitDisplayName: null }
    });
  });

  it("isLinkedToFixedExpenseAutoItem: 월별 등록 기록의 transaction_id 연결로만 판별한다", async () => {
    const { findUnique } = prisma.cardFixedExpenseOccurrence as { findUnique: jest.Mock };
    findUnique.mockResolvedValueOnce({ occurrenceId: 50n }).mockResolvedValueOnce(null);

    await expect(repository.isLinkedToFixedExpenseAutoItem(1n)).resolves.toBe(true);
    await expect(repository.isLinkedToFixedExpenseAutoItem(2n)).resolves.toBe(false);
    expect(findUnique).toHaveBeenNthCalledWith(1, {
      where: { transactionId: 1n },
      select: { occurrenceId: true }
    });
  });

  it("createInstallmentWithTransactions: allocations는 할부 항목으로만 저장하고(회차에는 만들지 않음) replaceTransactionId 원거래를 같은 트랜잭션에서 삭제한다", async () => {
    const installmentCreate = jest.fn().mockResolvedValue({ installmentId: 10n });
    const transactionCreate = jest.fn().mockResolvedValue({ transactionId: 1n });
    const transactionUpdate = jest.fn().mockResolvedValue({});
    const innerTx = {
      cardInstallment: { create: installmentCreate },
      transaction: { create: transactionCreate, update: transactionUpdate }
    };
    (prisma.$transaction as jest.Mock).mockImplementation((fn: (t: unknown) => unknown) => fn(innerTx));

    await repository.createInstallmentWithTransactions(
      {
        userId: 1n,
        cardId: 1n,
        categoryId: 5n,
        originalAmount: 900000,
        installmentMonths: 3,
        purchaseDate: new Date("2026-06-20"),
        allocations: items,
        replaceTransactionId: 77n
      },
      new Date()
    );

    const installmentData = installmentCreate.mock.calls[0][0].data;
    expect(installmentData.categorySplitYn).toBe(true);
    expect(installmentData.splitDisplayName).toBeNull();
    expect(installmentData.installmentItems.createMany.data).toEqual([
      { userId: 1n, categoryId: 5n, amount: 600000, itemName: "냉장고", sortOrder: 1 },
      { userId: 1n, categoryId: 1n, amount: 300000, itemName: null, sortOrder: 2 }
    ]);
    expect(transactionCreate).toHaveBeenCalledTimes(3);
    for (const call of transactionCreate.mock.calls) {
      expect(call[0].data).not.toHaveProperty("transactionItems");
    }
    expect(transactionUpdate).toHaveBeenCalledWith({
      where: { transactionId: 77n },
      data: { deletedYn: true }
    });
  });
});
