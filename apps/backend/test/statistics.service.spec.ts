import { HttpStatus } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AppException } from "../src/common/exceptions/app.exception";
import { StatisticsService } from "../src/modules/statistics/application/statistics.service";
import { StatisticsRepository } from "../src/modules/statistics/infrastructure/statistics.repository";

const decimal = (value: number) => ({ toNumber: () => value }) as Prisma.Decimal;

describe("StatisticsService", () => {
  const statisticsRepository = {
    groupAmountsByTransactionType: jest.fn(),
    groupDailyAmountsByTransactionType: jest.fn(),
    groupDailyExpenseAmountsByInstallmentOrigin: jest.fn(),
    groupAmountsByCategory: jest.fn(),
    groupCategoryAmountsByInstallmentOrigin: jest.fn(),
    groupExpensesByWalletAndCategory: jest.fn(),
    groupIncomesByWalletAndCategory: jest.fn(),
    getUserTimezoneSetting: jest.fn()
  } as unknown as jest.Mocked<StatisticsRepository>;

  const service = new StatisticsService(statisticsRepository);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date("2026-06-15T00:00:00.000Z"));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("returns monthly income and expense totals with daily items", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([
      { transactionType: "INCOME", amount: decimal(300000), transactionCount: 1 },
      { transactionType: "EXPENSE", amount: decimal(50000), transactionCount: 2 }
    ]);
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([
      {
        transactionDate: new Date("2026-06-01T00:00:00.000Z"),
        transactionType: "INCOME",
        amount: decimal(300000),
        transactionCount: 1
      },
      {
        transactionDate: new Date("2026-06-02T00:00:00.000Z"),
        transactionType: "EXPENSE",
        amount: decimal(50000),
        transactionCount: 2
      }
    ]);

    const result = await service.getMonthlyStatistics({
      userId: BigInt(1),
      month: "2026-06"
    });

    expect(result).toMatchObject({
      month: "2026-06",
      wallet_type: null,
      income_amount: 300000,
      expense_amount: 50000,
      net_amount: 250000,
      transaction_count: 3,
      daily_items: [
        {
          date: "2026-06-01",
          income_amount: 300000,
          expense_amount: 0,
          transaction_count: 1
        },
        {
          date: "2026-06-02",
          income_amount: 0,
          expense_amount: 50000,
          transaction_count: 2
        }
      ]
    });
    expect(statisticsRepository.groupAmountsByTransactionType).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: new Date("2026-06-01T00:00:00.000Z"),
        endDate: new Date("2026-06-30T00:00:00.000Z")
      })
    );
  });

  it("returns category statistics with rounded ratios and limit", async () => {
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      {
        categoryId: BigInt(1),
        amount: decimal(20000),
        transactionCount: 2,
        category: { categoryName: "Food", iconId: BigInt(11) }
      },
      {
        categoryId: BigInt(2),
        amount: decimal(10000),
        transactionCount: 1,
        category: { categoryName: "Cafe", iconId: BigInt(12) }
      }
    ]);

    const result = await service.getCategoryStatistics({
      userId: BigInt(1),
      startDate: "2026-06-01",
      endDate: "2026-06-30",
      limit: 1
    });

    expect(result).toMatchObject({
      start_date: "2026-06-01",
      end_date: "2026-06-30",
      total_amount: 30000,
      items: [
        {
          category_id: 1,
          category_name: "Food",
          icon_id: 11,
          amount: 20000,
          transaction_count: 2,
          ratio: 66.67
        }
      ]
    });
    expect(statisticsRepository.groupCategoryAmountsByInstallmentOrigin).toHaveBeenCalledWith(
      expect.objectContaining({ transactionType: "EXPENSE" })
    );
  });

  it("groups period statistics by month", async () => {
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([
      {
        transactionDate: new Date("2026-05-31T00:00:00.000Z"),
        transactionType: "EXPENSE",
        amount: decimal(10000),
        transactionCount: 1
      },
      {
        transactionDate: new Date("2026-06-01T00:00:00.000Z"),
        transactionType: "INCOME",
        amount: decimal(50000),
        transactionCount: 1
      },
      {
        transactionDate: new Date("2026-06-02T00:00:00.000Z"),
        transactionType: "EXPENSE",
        amount: decimal(7000),
        transactionCount: 1
      }
    ]);

    const result = await service.getPeriodStatistics({
      userId: BigInt(1),
      startDate: "2026-05-01",
      endDate: "2026-06-30",
      groupBy: "MONTH"
    });

    expect(result).toMatchObject({
      income_amount: 50000,
      expense_amount: 17000,
      net_amount: 33000,
      items: [
        {
          period: "2026-05",
          income_amount: 0,
          expense_amount: 10000,
          transaction_count: 1
        },
        {
          period: "2026-06",
          income_amount: 50000,
          expense_amount: 7000,
          transaction_count: 2
        }
      ]
    });
  });

  it("rejects invalid date range", async () => {
    await expect(
      service.getPeriodStatistics({
        userId: BigInt(1),
        startDate: "2026-07-01",
        endDate: "2026-06-30"
      })
    ).rejects.toMatchObject({
      code: "STAT_002",
      statusCode: HttpStatus.BAD_REQUEST
    } satisfies Partial<AppException>);
  });

  it("returns summary statistics with top category", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([
      { transactionType: "INCOME", amount: decimal(500000), transactionCount: 2 },
      { transactionType: "EXPENSE", amount: decimal(200000), transactionCount: 5 }
    ]);
    statisticsRepository.groupAmountsByCategory.mockResolvedValue([
      {
        categoryId: BigInt(1),
        amount: decimal(150000),
        transactionCount: 3,
        category: { categoryName: "식비", iconId: BigInt(3) }
      },
      {
        categoryId: BigInt(2),
        amount: decimal(50000),
        transactionCount: 2,
        category: { categoryName: "교통", iconId: BigInt(5) }
      }
    ]);

    const result = await service.getSummaryStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result).toMatchObject({
      month: "2026-06",
      income_amount: 500000,
      expense_amount: 200000,
      net_amount: 300000,
      transaction_count: 7,
      top_category: { category_id: 1, category_name: "식비", icon_id: 3, amount: 150000 }
    });
  });

  it("returns null top_category when no expense transactions", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([]);
    statisticsRepository.groupAmountsByCategory.mockResolvedValue([]);

    const result = await service.getSummaryStatistics({ userId: BigInt(1), month: "2026-01" });

    expect(result.top_category).toBeNull();
    expect(result.expense_amount).toBe(0);
  });

  it("returns category-top with 기타 when more than 5 categories", async () => {
    const makeGroup = (id: number, amount: number) => ({
      categoryId: BigInt(id),
      amount: decimal(amount),
      transactionCount: 1,
      category: { categoryName: `Cat${id}`, iconId: BigInt(id) }
    });
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      makeGroup(1, 60000),
      makeGroup(2, 50000),
      makeGroup(3, 40000),
      makeGroup(4, 30000),
      makeGroup(5, 20000),
      makeGroup(6, 10000),
      makeGroup(7, 5000)
    ]);

    const result = await service.getCategoryTopStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.items).toHaveLength(6);
    expect(result.items[0].rank).toBe(1);
    expect(result.items[4].rank).toBe(5);
    const others = result.items[5];
    expect(others.category_name).toBe("기타");
    expect(others.rank).toBeNull();
    expect(others.amount).toBe(15000);
    expect(result.total_expense).toBe(215000);
  });

  it("returns category-top without 기타 when 5 or fewer categories", async () => {
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      { categoryId: BigInt(1), amount: decimal(30000), transactionCount: 1, category: { categoryName: "Cat1", iconId: BigInt(1) } }
    ]);

    const result = await service.getCategoryTopStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.items).toHaveLength(1);
    expect(result.items.some((i: { category_name: string }) => i.category_name === "기타")).toBe(false);
  });

  it("returns calendar statistics with max daily expense", async () => {
    statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin.mockResolvedValue([
      { transactionDate: new Date("2026-06-01T00:00:00.000Z"), amount: decimal(30000) },
      { transactionDate: new Date("2026-06-03T00:00:00.000Z"), amount: decimal(80000) }
    ]);

    const result = await service.getCalendarStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.month).toBe("2026-06");
    expect(result.max_daily_expense).toBe(80000);
    expect(result.daily_items).toEqual([
      { date: "2026-06-01", expense_amount: 30000 },
      { date: "2026-06-03", expense_amount: 80000 }
    ]);
  });

  it("달력 히트맵은 할부 원금 기준 일별 집계를 사용한다", async () => {
    statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin.mockResolvedValue([]);

    await service.getCalendarStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(
      statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin
    ).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "EXPENSE" }));
    // 회차별로 중복 집계되는 기존 일별 집계는 더 이상 사용하지 않는다.
    expect(statisticsRepository.groupDailyAmountsByTransactionType).not.toHaveBeenCalled();
  });

  it("할부를 구매일에 원금으로 1회만 반영한 일별 합계를 달력 히트맵에 노출한다", async () => {
    // 6/1: 일반 지출 30,000 + 6/1 구매한 3개월 할부 원금 300,000 = 330,000
    // 7/1, 8/1 회차分은 repository 2-pass 집계에서 이미 빠져 있다.
    statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin.mockResolvedValue([
      { transactionDate: new Date("2026-06-01T00:00:00.000Z"), amount: decimal(330000) },
      { transactionDate: new Date("2026-06-03T00:00:00.000Z"), amount: decimal(80000) }
    ]);

    const result = await service.getCalendarStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.daily_items).toEqual([
      { date: "2026-06-01", expense_amount: 330000 },
      { date: "2026-06-03", expense_amount: 80000 }
    ]);
    expect(result.max_daily_expense).toBe(330000);
  });

  it("월간 통계는 기존 일별 집계를 그대로 사용한다", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([]);
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([]);

    await service.getMonthlyStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(statisticsRepository.groupDailyAmountsByTransactionType).toHaveBeenCalled();
    expect(
      statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin
    ).not.toHaveBeenCalled();
  });

  it("returns empty calendar when no expense data", async () => {
    statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin.mockResolvedValue([]);

    const result = await service.getCalendarStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.max_daily_expense).toBe(0);
    expect(result.daily_items).toEqual([]);
  });

  it("returns sankey nodes and links for mixed wallet/category data", async () => {
    statisticsRepository.groupExpensesByWalletAndCategory.mockResolvedValue([
      { walletId: BigInt(10), walletType: "ACCOUNT", walletName: "우리은행", categoryId: BigInt(1), amount: decimal(100000), category: { categoryName: "식비", iconId: BigInt(3) } },
      { walletId: BigInt(20), walletType: "CARD", walletName: "신한카드", categoryId: BigInt(1), amount: decimal(50000), category: { categoryName: "식비", iconId: BigInt(3) } },
      { walletId: BigInt(20), walletType: "CARD", walletName: "신한카드", categoryId: BigInt(2), amount: decimal(30000), category: { categoryName: "교통", iconId: BigInt(5) } }
    ]);
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      { categoryId: BigInt(1), amount: decimal(150000), transactionCount: 2, category: { categoryName: "식비", iconId: BigInt(3) } },
      { categoryId: BigInt(2), amount: decimal(30000), transactionCount: 1, category: { categoryName: "교통", iconId: BigInt(5) } }
    ]);

    const result = await service.getSankeyStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.total_expense).toBe(180000);
    expect(result.nodes.find((n: { id: string }) => n.id === "total")?.value).toBe(180000);
    expect(result.nodes.find((n: { id: string }) => n.id === "w_10")?.value).toBe(100000);
    expect(result.nodes.find((n: { id: string }) => n.id === "w_20")?.value).toBe(80000);
    expect(result.links.some((l: { source: string; target: string }) => l.source === "total" && l.target === "w_10")).toBe(true);
    expect(result.links.some((l: { source: string; target: string }) => l.source === "w_10" && l.target === "cat_1")).toBe(true);
  });

  it("returns empty sankey when no expense data", async () => {
    statisticsRepository.groupExpensesByWalletAndCategory.mockResolvedValue([]);
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([]);

    const result = await service.getSankeyStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(result.nodes).toEqual([]);
    expect(result.links).toEqual([]);
  });

  it("applies wallet_type filter to monthly statistics", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([
      { transactionType: "EXPENSE", amount: decimal(80000), transactionCount: 3 }
    ]);
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([]);

    await service.getMonthlyStatistics({ userId: BigInt(1), month: "2026-06", walletType: "CARD" });

    expect(statisticsRepository.groupAmountsByTransactionType).toHaveBeenCalledWith(
      expect.objectContaining({ walletType: "CARD" })
    );
  });

  it("applies wallet_type filter to category top statistics", async () => {
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      {
        categoryId: BigInt(1),
        amount: decimal(50000),
        transactionCount: 2,
        category: { categoryName: "식비", iconId: BigInt(1) }
      }
    ]);

    await service.getCategoryTopStatistics({ userId: BigInt(1), month: "2026-06", walletType: "ACCOUNT" });

    expect(statisticsRepository.groupCategoryAmountsByInstallmentOrigin).toHaveBeenCalledWith(
      expect.objectContaining({ walletType: "ACCOUNT" })
    );
  });

  // 카드 결제 나눠 등록(#461): Top 5·Sankey(지출)는 카테고리별 지출 통계와 같은 구매일 원금 1회 기준을 쓴다.
  it("지출 Top 5는 구매일 원금 기준 집계를 사용하고 회차 기준 집계는 호출하지 않는다", async () => {
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      { categoryId: BigInt(4), amount: decimal(600000), transactionCount: 1, category: { categoryName: "전자제품", iconId: BigInt(1) } },
      { categoryId: BigInt(2), amount: decimal(300000), transactionCount: 1, category: { categoryName: "생활비", iconId: BigInt(2) } }
    ]);

    const result = await service.getCategoryTopStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(statisticsRepository.groupAmountsByCategory).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      total_expense: 900000,
      items: [
        { rank: 1, category_name: "전자제품", amount: 600000, ratio: 66.67 },
        { rank: 2, category_name: "생활비", amount: 300000, ratio: 33.33 }
      ]
    });
  });

  it("수입 Top 5는 기존 수입 거래 기준 집계를 유지한다", async () => {
    statisticsRepository.groupAmountsByCategory.mockResolvedValue([
      { categoryId: BigInt(1), amount: decimal(300000), transactionCount: 1, category: { categoryName: "급여", iconId: BigInt(1) } }
    ]);

    const result = await service.getCategoryTopStatistics({
      userId: BigInt(1),
      month: "2026-06",
      transactionType: "INCOME"
    });

    expect(statisticsRepository.groupCategoryAmountsByInstallmentOrigin).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total_income: 300000 });
  });

  it("지출 Sankey의 지갑 노드와 카테고리 노드는 같은 구매일 원금 기준이라 링크 합이 일치한다", async () => {
    // 신한카드 900,000원 3개월 할부(전자제품 600,000 + 생활비 300,000, 구매일 1회)
    statisticsRepository.groupExpensesByWalletAndCategory.mockResolvedValue([
      { walletId: BigInt(20), walletType: "CARD", walletName: "신한카드", categoryId: BigInt(4), amount: decimal(600000), category: { categoryName: "전자제품", iconId: BigInt(1) } },
      { walletId: BigInt(20), walletType: "CARD", walletName: "신한카드", categoryId: BigInt(2), amount: decimal(300000), category: { categoryName: "생활비", iconId: BigInt(2) } }
    ]);
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([
      { categoryId: BigInt(4), amount: decimal(600000), transactionCount: 1, category: { categoryName: "전자제품", iconId: BigInt(1) } },
      { categoryId: BigInt(2), amount: decimal(300000), transactionCount: 1, category: { categoryName: "생활비", iconId: BigInt(2) } }
    ]);

    const result = await service.getSankeyStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(statisticsRepository.groupAmountsByCategory).not.toHaveBeenCalled();
    expect(result.total_expense).toBe(900000);
    expect(result.links).toEqual([
      { source: "total", target: "w_20", value: 900000 },
      { source: "w_20", target: "cat_4", value: 600000 },
      { source: "w_20", target: "cat_2", value: 300000 }
    ]);
  });

  it("월간 요약의 top_category는 현행 회차 금액 기준 집계를 유지한다", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([]);
    statisticsRepository.groupAmountsByCategory.mockResolvedValue([]);

    await service.getSummaryStatistics({ userId: BigInt(1), month: "2026-06" });

    expect(statisticsRepository.groupAmountsByCategory).toHaveBeenCalled();
    expect(statisticsRepository.groupCategoryAmountsByInstallmentOrigin).not.toHaveBeenCalled();
  });

  it("groups period statistics by day when groupBy is not specified", async () => {
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([
      {
        transactionDate: new Date("2026-06-01T00:00:00.000Z"),
        transactionType: "EXPENSE",
        amount: decimal(15000),
        transactionCount: 1
      },
      {
        transactionDate: new Date("2026-06-02T00:00:00.000Z"),
        transactionType: "INCOME",
        amount: decimal(30000),
        transactionCount: 1
      }
    ]);

    const result = await service.getPeriodStatistics({
      userId: BigInt(1),
      startDate: "2026-06-01",
      endDate: "2026-06-07"
    });

    expect(result.items[0].period).toBe("2026-06-01");
    expect(result.items[1].period).toBe("2026-06-02");
    expect(result.income_amount).toBe(30000);
    expect(result.expense_amount).toBe(15000);
  });

  it("rejects card income category statistics", async () => {
    await expect(
      service.getCategoryStatistics({
        userId: BigInt(1),
        startDate: "2026-06-01",
        endDate: "2026-06-30",
        transactionType: "INCOME",
        walletType: "CARD",
        limit: 10
      })
    ).rejects.toMatchObject({
      code: "STAT_002",
      statusCode: HttpStatus.BAD_REQUEST
    } satisfies Partial<AppException>);
  });

  it("passes userId to repository for category statistics exclusion filtering", async () => {
    statisticsRepository.groupAmountsByTransactionType.mockResolvedValue([]);
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([]);
    statisticsRepository.groupAmountsByCategory.mockResolvedValue([]);

    await service.getMonthlyStatistics({ userId: BigInt(42), month: "2026-06" });

    expect(statisticsRepository.groupAmountsByTransactionType).toHaveBeenCalledWith(
      expect.objectContaining({ userId: BigInt(42) })
    );
    expect(statisticsRepository.groupDailyAmountsByTransactionType).toHaveBeenCalledWith(
      expect.objectContaining({ userId: BigInt(42) })
    );
  });

  it("passes userId to repository for period statistics exclusion filtering", async () => {
    statisticsRepository.groupDailyAmountsByTransactionType.mockResolvedValue([]);

    await service.getPeriodStatistics({
      userId: BigInt(42),
      startDate: "2026-06-01",
      endDate: "2026-06-30"
    });

    expect(statisticsRepository.groupDailyAmountsByTransactionType).toHaveBeenCalledWith(
      expect.objectContaining({ userId: BigInt(42) })
    );
  });

  it("passes userId to repository for category exclusion in category statistics", async () => {
    statisticsRepository.groupCategoryAmountsByInstallmentOrigin.mockResolvedValue([]);

    await service.getCategoryStatistics({
      userId: BigInt(42),
      startDate: "2026-06-01",
      endDate: "2026-06-30",
      limit: 10
    });

    expect(statisticsRepository.groupCategoryAmountsByInstallmentOrigin).toHaveBeenCalledWith(
      expect.objectContaining({ userId: BigInt(42) })
    );
  });
});
