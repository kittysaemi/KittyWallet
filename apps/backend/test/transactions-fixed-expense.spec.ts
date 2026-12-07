import { TransactionsService } from "../src/modules/transactions/application/transactions.service";
import { FixedExpenseOccurrenceService } from "../src/modules/fixed-expense/application/fixed-expense-occurrence.service";
import { TransactionsRepository } from "../src/modules/transactions/infrastructure/transactions.repository";

// 거래 목록·삭제와 자동등록 항목(#462)의 연동: include_scheduled, is_scheduled, fixed_expense_occurrence_id, 삭제 시 CANCELLED.
describe("TransactionsService — 카드 고정지출 자동등록 연동(#462)", () => {
  const now = new Date("2027-01-10T03:00:00.000Z");
  const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

  const makeTx = (overrides = {}) => ({
    transactionId: 100n,
    userId: 1n,
    categoryId: 3n,
    walletId: 2n,
    walletType: "CARD",
    transactionType: "EXPENSE",
    amount: { toNumber: () => 17000 },
    interest: 0,
    memo: null,
    transactionDate: d("2027-01-20"),
    nextMonthCashYn: false,
    fixedExpenseYn: true,
    autoRegisteredYn: true,
    installmentId: null,
    installmentSeq: null,
    installmentTotalCount: null,
    transferGroupId: null,
    cardInstallment: null,
    category: { categoryName: "구독" },
    fixedExpenseOccurrence: { occurrenceId: 50n, targetMonth: d("2027-01-01") },
    createdAt: now,
    updatedAt: now,
    ...overrides
  });

  const repo = {
    findMany: jest.fn(),
    count: jest.fn(),
    sumCardExpense: jest.fn(),
    getUserTimezoneSetting: jest.fn(),
    findAccountsByIds: jest.fn(),
    findCardsByIds: jest.fn(),
    findById: jest.fn(),
    softDeleteWithBalance: jest.fn()
  } as unknown as jest.Mocked<TransactionsRepository>;
  const occurrences = {
    cancelByDeletedTransaction: jest.fn()
  } as unknown as jest.Mocked<FixedExpenseOccurrenceService>;
  const service = new TransactionsService(repo, occurrences);

  const baseCommand = { userId: 1n, page: 1, limit: 20, sort: "transaction_date_desc" };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    repo.getUserTimezoneSetting.mockResolvedValue(null);
    repo.findAccountsByIds.mockResolvedValue([]);
    repo.findCardsByIds.mockResolvedValue([
      { cardId: 2n, cardName: "신한카드", deletedYn: false, useYn: true }
    ]);
    repo.count.mockResolvedValue(1);
    repo.sumCardExpense.mockResolvedValue(0);
  });
  afterEach(() => jest.useRealTimers());

  it("include_scheduled를 전달하지 않으면 기존대로 오늘 이후 거래를 목록·건수에서 제외한다", async () => {
    repo.findMany.mockResolvedValue([]);

    await service.getTransactions(baseCommand);

    const condition = repo.findMany.mock.calls[0][0];
    expect(condition.visibleUntil).toEqual(d("2027-01-10"));
    expect(repo.count.mock.calls[0][0].visibleUntil).toEqual(d("2027-01-10"));
  });

  it("include_scheduled=true이면 목록·건수·페이지에 같은 조건으로 예정 거래를 포함하되 카드 기간 사용액은 오늘까지만 센다", async () => {
    repo.findMany.mockResolvedValue([makeTx()] as never);

    const result = await service.getTransactions({
      ...baseCommand,
      walletType: "CARD",
      walletId: 2,
      includeScheduled: true
    });

    expect(repo.findMany.mock.calls[0][0].visibleUntil).toBeUndefined();
    expect(repo.count.mock.calls[0][0].visibleUntil).toBeUndefined();
    // 카드 기간 사용액(period_summary)은 거래일이 도래했을 때 반영한다.
    expect(repo.sumCardExpense).toHaveBeenCalledWith(1n, 2n, undefined, undefined, d("2027-01-10"));
    expect(result.items[0]).toMatchObject({
      transaction_date: "2027-01-20",
      is_scheduled: true,
      auto_registered_yn: true,
      fixed_expense_occurrence_id: 50,
      fixed_expense_target_month: "2027-01"
    });
  });

  it("거래일이 오늘이거나 이전이면 is_scheduled=false, 월별 기록이 없으면 occurrence id는 null이다", async () => {
    repo.findMany.mockResolvedValue([
      makeTx({ transactionDate: d("2027-01-10"), fixedExpenseOccurrence: null }),
      makeTx({ transactionId: 101n, transactionDate: d("2027-01-05") })
    ] as never);

    const result = await service.getTransactions({ ...baseCommand, includeScheduled: true });

    expect(result.items.map((i) => i.is_scheduled)).toEqual([false, false]);
    expect(result.items[0].fixed_expense_occurrence_id).toBeNull();
  });

  it("할부 회차는 거래일이 미래여도 예정 거래가 아니다", async () => {
    repo.findMany.mockResolvedValue([
      makeTx({ installmentId: 9n, installmentSeq: 2, installmentTotalCount: 3 })
    ] as never);

    const result = await service.getTransactions({ ...baseCommand, includeScheduled: true });

    expect(result.items[0].is_scheduled).toBe(false);
  });

  it("거래 상세에도 is_scheduled와 fixed_expense_occurrence_id를 내려준다", async () => {
    repo.findById.mockResolvedValue(makeTx() as never);

    const detail = await service.getTransaction(100n, 1n);

    expect(detail).toMatchObject({ is_scheduled: true, fixed_expense_occurrence_id: 50 });
  });

  it("자동등록 거래를 삭제하면 해당 월 기록을 CANCELLED로 처리한다", async () => {
    repo.findById.mockResolvedValue(makeTx() as never);
    repo.softDeleteWithBalance.mockResolvedValue({
      transactionId: 100n,
      updatedAt: now
    } as never);

    await service.deleteTransaction(100n, 1n);

    expect(occurrences.cancelByDeletedTransaction).toHaveBeenCalledWith(1n, 100n);
  });
});
