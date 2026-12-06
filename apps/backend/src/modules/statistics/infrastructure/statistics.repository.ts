import { Injectable } from "@nestjs/common";
import { Prisma, TransactionType, WalletType } from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";

export interface StatisticsCondition {
  userId: bigint;
  startDate?: Date;
  endDate?: Date;
  walletType?: WalletType;
  walletId?: bigint;
  transactionType?: TransactionType;
  // 이 날짜(사용자 설정 timezone 기준 오늘, UTC 자정) 이후의 할부가 아닌 거래를 집계에서 제외한다(#443).
  visibleUntil?: Date;
}

export interface TransactionTypeAmountGroup {
  transactionType: TransactionType;
  amount: Prisma.Decimal | null;
  transactionCount: number;
}

export interface DailyTransactionTypeAmountGroup extends TransactionTypeAmountGroup {
  transactionDate: Date;
}

export interface DailyAmountGroup {
  transactionDate: Date;
  amount: Prisma.Decimal | null;
}

export interface CategoryAmountGroup {
  categoryId: bigint;
  amount: Prisma.Decimal | null;
  transactionCount: number;
  category: {
    categoryName: string;
    iconId: bigint;
  } | null;
}

export interface WalletCategoryGroup {
  walletId: bigint;
  walletType: WalletType;
  walletName: string;
  categoryId: bigint;
  amount: Prisma.Decimal | null;
  category: {
    categoryName: string;
    iconId: bigint;
  } | null;
}

/** 나눠 등록한 결제(#461)의 항목 1행. 같은 결제는 같은 paymentKey를 가진다. */
interface SplitExpenseRow {
  paymentKey: string;
  date: Date;
  walletType: WalletType;
  walletId: bigint;
  categoryId: bigint;
  amount: number;
}

@Injectable()
export class StatisticsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getUserTimezoneSetting(userId: bigint): Promise<unknown> {
    const setting = await this.prisma.userSetting.findUnique({
      where: { userId_settingKey: { userId, settingKey: "timezone" } },
      select: { settingValue: true }
    });
    return setting?.settingValue ?? null;
  }

  // applyCategoryFilter=false는 나눠 등록 항목(#461)을 집계할 때 쓴다. 나눈 결제는 상위 결제의
  // 대표 카테고리가 아니라 항목의 카테고리로 통계 제외 여부를 판단하므로 상위 카테고리 조건을 뺀다.
  private buildWhere(
    condition: StatisticsCondition,
    applyCategoryFilter = true
  ): Prisma.TransactionWhereInput {
    return {
      userId: condition.userId,
      deletedYn: false,
      ...(condition.startDate && condition.endDate
        ? { transactionDate: { gte: condition.startDate, lte: condition.endDate } }
        : {}),
      ...(applyCategoryFilter
        ? {
            category: {
              categoryUserSettings: {
                none: {
                  userId: condition.userId,
                  includeInStatistics: false
                }
              }
            }
          }
        : {}),
      ...(condition.walletType ? { walletType: condition.walletType } : {}),
      ...(condition.walletId ? { walletId: condition.walletId } : {}),
      ...(condition.transactionType ? { transactionType: condition.transactionType } : {}),
      // 오늘 이후 날짜의 할부가 아닌 거래(카드 고정지출 자동 등록 거래)는 해당 날짜가 될 때까지
      // 집계하지 않는다. 할부 회차는 기존 할부 집계 기준을 그대로 따른다(#443).
      ...(condition.visibleUntil
        ? {
            OR: [
              { transactionDate: { lte: condition.visibleUntil } },
              { installmentId: { not: null } }
            ]
          }
        : {})
    };
  }

  /** 할부 원금 집계 pass에서 사용하는 CARD_INSTALLMENT 조회 조건. */
  private buildInstallmentWhere(
    condition: StatisticsCondition,
    applyCategoryFilter = true
  ): Prisma.CardInstallmentWhereInput {
    return {
      userId: condition.userId,
      deletedYn: false,
      ...(condition.startDate && condition.endDate
        ? { purchaseDate: { gte: condition.startDate, lte: condition.endDate } }
        : {}),
      ...(condition.walletId ? { cardId: condition.walletId } : {}),
      ...(applyCategoryFilter
        ? {
            category: {
              categoryUserSettings: {
                none: { userId: condition.userId, includeInStatistics: false }
              }
            }
          }
        : {})
    };
  }

  /** 항목 카테고리에 적용하는 통계 제외(include_in_statistics=false) 조건(#461). */
  private buildItemCategoryFilter(condition: StatisticsCondition) {
    return {
      categoryUserSettings: {
        none: { userId: condition.userId, includeInStatistics: false }
      }
    };
  }

  /**
   * 나눠 등록한 결제(#461)의 구매일 기준 지출 행을 모은다. 일시불은 거래일, 할부는 구매일(최초 결제일)에
   * 최초 원금의 항목 배분을 1회만 반영하며 할부 회차 금액은 항목으로 쪼개지 않는다.
   *
   * - 통계 제외 카테고리는 항목의 카테고리에 적용한다(같은 결제의 다른 카테고리 항목은 집계된다).
   * - 나눈 일시불에 기록된 이자는 항목에 배분하지 않고 대표 카테고리(TRANSACTION.category_id)에 귀속한다(초안 가정).
   * - 항목이 없는 결제는 이 pass에 나오지 않는다. 호출하는 쪽의 기존 pass가 그대로 처리한다.
   */
  private async findSplitExpenseRows(condition: StatisticsCondition): Promise<SplitExpenseRow[]> {
    const itemCategoryFilter = this.buildItemCategoryFilter(condition);
    // 할부는 카드 전용이므로 계좌로 필터링한 경우 할부 항목 pass 자체를 건너뛴다.
    const skipInstallmentPass = condition.walletType === "ACCOUNT";

    const lumpSumWhere = {
      ...this.buildWhere(condition, false),
      transactionType: TransactionType.EXPENSE,
      installmentId: null
    };

    const [transactionItems, interestTransactions, installmentItems] = await Promise.all([
      this.prisma.transactionItem.findMany({
        where: {
          userId: condition.userId,
          category: itemCategoryFilter,
          transaction: lumpSumWhere
        },
        select: {
          transactionId: true,
          categoryId: true,
          amount: true,
          transaction: { select: { transactionDate: true, walletType: true, walletId: true } }
        }
      }),
      this.prisma.transaction.findMany({
        where: {
          ...this.buildWhere(condition),
          transactionType: TransactionType.EXPENSE,
          installmentId: null,
          interest: { gt: 0 },
          transactionItems: { some: {} }
        },
        select: {
          transactionId: true,
          categoryId: true,
          interest: true,
          transactionDate: true,
          walletType: true,
          walletId: true
        }
      }),
      skipInstallmentPass
        ? Promise.resolve([])
        : this.prisma.cardInstallmentItem.findMany({
            where: {
              userId: condition.userId,
              category: itemCategoryFilter,
              installment: this.buildInstallmentWhere(condition, false)
            },
            select: {
              installmentId: true,
              categoryId: true,
              amount: true,
              installment: { select: { purchaseDate: true, cardId: true } }
            }
          })
    ]);

    return [
      ...transactionItems.map((row) => ({
        paymentKey: `T${row.transactionId}`,
        date: row.transaction.transactionDate,
        walletType: row.transaction.walletType,
        walletId: row.transaction.walletId,
        categoryId: row.categoryId,
        amount: row.amount.toNumber()
      })),
      ...interestTransactions.map((row) => ({
        paymentKey: `T${row.transactionId}`,
        date: row.transactionDate,
        walletType: row.walletType,
        walletId: row.walletId,
        categoryId: row.categoryId,
        amount: row.interest
      })),
      ...installmentItems.map((row) => ({
        paymentKey: `I${row.installmentId}`,
        date: row.installment.purchaseDate,
        walletType: WalletType.CARD,
        walletId: row.installment.cardId,
        categoryId: row.categoryId,
        amount: row.amount.toNumber()
      }))
    ];
  }

  async groupAmountsByTransactionType(
    condition: StatisticsCondition
  ): Promise<TransactionTypeAmountGroup[]> {
    const rows = await this.prisma.transaction.groupBy({
      by: ["transactionType"],
      where: this.buildWhere(condition),
      _sum: { amount: true, interest: true },
      _count: { _all: true }
    });

    return rows.map((row) => {
      const combined = (row._sum.amount?.toNumber() ?? 0) + Number(row._sum.interest ?? 0);
      return {
        transactionType: row.transactionType,
        amount: new Prisma.Decimal(combined),
        transactionCount: row._count._all
      };
    });
  }

  async groupDailyAmountsByTransactionType(
    condition: StatisticsCondition
  ): Promise<DailyTransactionTypeAmountGroup[]> {
    const rows = await this.prisma.transaction.groupBy({
      by: ["transactionDate", "transactionType"],
      where: this.buildWhere(condition),
      _sum: { amount: true, interest: true },
      _count: { _all: true },
      orderBy: [{ transactionDate: "asc" }, { transactionType: "asc" }]
    });

    return rows.map((row) => {
      const combined = (row._sum.amount?.toNumber() ?? 0) + Number(row._sum.interest ?? 0);
      return {
        transactionDate: row.transactionDate,
        transactionType: row.transactionType,
        amount: new Prisma.Decimal(combined),
        transactionCount: row._count._all
      };
    });
  }

  /**
   * 일별 지출 합계를 할부 원금 기준으로 집계한다. (카테고리 통계 #369와 동일한 2-pass 방식)
   *
   * 1) 할부가 아닌 EXPENSE 거래는 transactionDate 기준으로 그대로 합산한다.
   * 2) 할부 거래는 회차별 금액을 합산하지 않고, CARD_INSTALLMENT의 최초 구매일(purchaseDate)에
   *    원금(originalAmount)을 1회만 더한다.
   *
   * 이렇게 하면 3개월 할부 30만원이 매달 10만원씩 3번 잡히는 대신, 구매일 하루에 30만원으로 잡힌다.
   *
   * 나눠 등록한 결제(#461)는 위 두 pass에서 빼고(항목이 없는 결제만 기존 pass가 처리한다),
   * 항목 금액을 구매일에 반영하되 통계 제외 카테고리의 항목만 뺀다.
   */
  async groupDailyExpenseAmountsByInstallmentOrigin(
    condition: StatisticsCondition
  ): Promise<DailyAmountGroup[]> {
    const nonInstallmentWhere = {
      ...this.buildWhere(condition),
      transactionType: TransactionType.EXPENSE,
      installmentId: null,
      transactionItems: { none: {} }
    };

    // 할부는 카드 전용이므로 계좌로 필터링한 경우 할부 pass 자체를 건너뛴다.
    const skipInstallmentPass = condition.walletType === "ACCOUNT";

    const [nonInstallmentRows, installmentRows, splitRows] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ["transactionDate"],
        where: nonInstallmentWhere,
        _sum: { amount: true, interest: true }
      }),
      skipInstallmentPass
        ? Promise.resolve([])
        : this.prisma.cardInstallment.groupBy({
            by: ["purchaseDate"],
            where: { ...this.buildInstallmentWhere(condition), installmentItems: { none: {} } },
            _sum: { originalAmount: true }
          }),
      this.findSplitExpenseRows(condition)
    ]);

    const amountMap = new Map<string, { date: Date; amount: number }>();

    const addAmount = (date: Date, amount: number) => {
      const key = date.toISOString();
      const existing = amountMap.get(key);
      amountMap.set(key, { date, amount: (existing?.amount ?? 0) + amount });
    };

    for (const row of nonInstallmentRows) {
      addAmount(
        row.transactionDate,
        (row._sum.amount?.toNumber() ?? 0) + Number(row._sum.interest ?? 0)
      );
    }

    for (const row of installmentRows) {
      addAmount(row.purchaseDate, row._sum.originalAmount?.toNumber() ?? 0);
    }

    for (const row of splitRows) {
      addAmount(row.date, row.amount);
    }

    return Array.from(amountMap.values())
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map(({ date, amount }) => ({
        transactionDate: date,
        amount: new Prisma.Decimal(amount)
      }));
  }

  /**
   * 지갑·카테고리별 지출을 카테고리별 지출 통계와 같은 기준(구매일 원금 1회, 항목 단위)으로 집계한다(#461).
   * 지출 Sankey가 사용한다. 지갑 노드와 카테고리 노드의 금액이 같은 기준을 써야 링크 합이 일치한다.
   *
   * 1) 할부가 아니고 항목이 없는 EXPENSE 거래는 amount + interest를 그대로 합산한다.
   * 2) 항목이 없는 할부는 구매일 기준 원금(originalAmount)을 카드·카테고리별로 1회 합산한다(회차 금액 미사용).
   * 3) 나눠 등록한 결제는 같은 지갑에서 항목 카테고리별로 합산한다.
   */
  async groupExpensesByWalletAndCategory(
    condition: StatisticsCondition
  ): Promise<WalletCategoryGroup[]> {
    const skipInstallmentPass = condition.walletType === "ACCOUNT";

    const [nonInstallmentRows, installmentRows, splitRows] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ["walletId", "walletType", "categoryId"],
        where: {
          ...this.buildWhere(condition),
          transactionType: TransactionType.EXPENSE,
          installmentId: null,
          transactionItems: { none: {} }
        },
        _sum: { amount: true, interest: true }
      }),
      skipInstallmentPass
        ? Promise.resolve([])
        : this.prisma.cardInstallment.groupBy({
            by: ["cardId", "categoryId"],
            where: { ...this.buildInstallmentWhere(condition), installmentItems: { none: {} } },
            _sum: { originalAmount: true }
          }),
      this.findSplitExpenseRows(condition)
    ]);

    const amountMap = new Map<
      string,
      { walletId: bigint; walletType: WalletType; categoryId: bigint; amount: number }
    >();
    const addAmount = (
      walletType: WalletType,
      walletId: bigint,
      categoryId: bigint,
      amount: number
    ) => {
      const key = `${walletType}|${walletId}|${categoryId}`;
      const existing = amountMap.get(key);
      amountMap.set(key, {
        walletId,
        walletType,
        categoryId,
        amount: (existing?.amount ?? 0) + amount
      });
    };

    for (const row of nonInstallmentRows) {
      addAmount(
        row.walletType,
        row.walletId,
        row.categoryId,
        (row._sum.amount?.toNumber() ?? 0) + Number(row._sum.interest ?? 0)
      );
    }
    for (const row of installmentRows) {
      addAmount(
        WalletType.CARD,
        row.cardId,
        row.categoryId,
        row._sum.originalAmount?.toNumber() ?? 0
      );
    }
    for (const row of splitRows) {
      addAmount(row.walletType, row.walletId, row.categoryId, row.amount);
    }

    return this.attachWalletAndCategoryNames(
      Array.from(amountMap.values())
        .sort((a, b) => b.amount - a.amount)
        .map((row) => ({
          walletId: row.walletId,
          walletType: row.walletType,
          categoryId: row.categoryId,
          _sum: { amount: new Prisma.Decimal(row.amount) }
        }))
    );
  }

  async groupIncomesByWalletAndCategory(
    condition: StatisticsCondition
  ): Promise<WalletCategoryGroup[]> {
    const rows = await this.prisma.transaction.groupBy({
      by: ["walletId", "walletType", "categoryId"],
      where: {
        ...this.buildWhere(condition),
        transactionType: "INCOME"
      },
      _sum: { amount: true },
      orderBy: { _sum: { amount: "desc" } }
    });

    return this.attachWalletAndCategoryNames(rows);
  }

  private async attachWalletAndCategoryNames(
    rows: {
      walletId: bigint;
      walletType: WalletType;
      categoryId: bigint;
      _sum: { amount: Prisma.Decimal | null };
    }[]
  ): Promise<WalletCategoryGroup[]> {
    const categoryIds = [...new Set(rows.map((r) => r.categoryId))];
    const accountIds = rows.filter((r) => r.walletType === "ACCOUNT").map((r) => r.walletId);
    const cardIds = rows.filter((r) => r.walletType === "CARD").map((r) => r.walletId);

    const [categories, accounts, cards] = await Promise.all([
      categoryIds.length
        ? this.prisma.category.findMany({
            where: { categoryId: { in: categoryIds } },
            select: { categoryId: true, categoryName: true, iconId: true }
          })
        : [],
      accountIds.length
        ? this.prisma.account.findMany({
            where: { accountId: { in: accountIds } },
            select: { accountId: true, accountName: true }
          })
        : [],
      cardIds.length
        ? this.prisma.card.findMany({
            where: { cardId: { in: cardIds } },
            select: { cardId: true, cardName: true }
          })
        : []
    ]);

    const categoryMap = new Map(categories.map((c) => [String(c.categoryId), c]));
    const walletNameMap = new Map<string, string>();
    accounts.forEach((a) => walletNameMap.set(String(a.accountId), a.accountName));
    cards.forEach((c) => walletNameMap.set(String(c.cardId), c.cardName));

    return rows.map((row) => ({
      walletId: row.walletId,
      walletType: row.walletType,
      walletName: walletNameMap.get(String(row.walletId)) ?? "알 수 없음",
      categoryId: row.categoryId,
      amount: row._sum.amount,
      category: categoryMap.get(String(row.categoryId)) ?? null
    }));
  }

  async groupAmountsByCategory(condition: StatisticsCondition): Promise<CategoryAmountGroup[]> {
    const rows = await this.prisma.transaction.groupBy({
      by: ["categoryId"],
      where: this.buildWhere(condition),
      _sum: { amount: true, interest: true },
      _count: { _all: true },
      orderBy: { _sum: { amount: "desc" } }
    });

    const categoryIds = rows.map((row) => row.categoryId);
    const categories = categoryIds.length
      ? await this.prisma.category.findMany({
          where: { categoryId: { in: categoryIds } },
          select: {
            categoryId: true,
            categoryName: true,
            iconId: true
          }
        })
      : [];
    const categoryMap = new Map(
      categories.map((category) => [String(category.categoryId), category])
    );

    return rows.map((row) => {
      const combined = (row._sum.amount?.toNumber() ?? 0) + Number(row._sum.interest ?? 0);
      return {
        categoryId: row.categoryId,
        amount: new Prisma.Decimal(combined),
        transactionCount: row._count._all,
        category: categoryMap.get(String(row.categoryId)) ?? null
      };
    });
  }

  /**
   * 카테고리별 지출을 구매일 원금 1회 기준으로 집계한다(카테고리 통계·Top 5·카테고리별 지출합계).
   * 나눠 등록한 결제(#461)는 항목 금액을 항목 카테고리별로 집계하고, 같은 결제의 동일 카테고리 항목 행은
   * 1건으로 센다. 항목이 없는 결제는 기존 방식 그대로이다.
   */
  async groupCategoryAmountsByInstallmentOrigin(
    condition: StatisticsCondition
  ): Promise<CategoryAmountGroup[]> {
    const nonInstallmentWhere = {
      ...this.buildWhere(condition),
      transactionType: TransactionType.EXPENSE,
      installmentId: null,
      transactionItems: { none: {} }
    };

    const installmentWhere = {
      ...this.buildInstallmentWhere(condition),
      installmentItems: { none: {} }
    };

    const skipInstallmentPass = condition.walletType === "ACCOUNT";

    const [nonInstallmentRows, installmentRows, splitRows] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ["categoryId"],
        where: nonInstallmentWhere,
        _sum: { amount: true, interest: true },
        _count: { _all: true }
      }),
      skipInstallmentPass
        ? Promise.resolve([])
        : this.prisma.cardInstallment.groupBy({
            by: ["categoryId"],
            where: installmentWhere,
            _sum: { originalAmount: true },
            _count: { _all: true }
          }),
      this.findSplitExpenseRows(condition)
    ]);

    const amountMap = new Map<string, { amount: number; count: number }>();

    for (const row of nonInstallmentRows) {
      const key = String(row.categoryId);
      const amount = (row._sum.amount?.toNumber() ?? 0) + Number(row._sum.interest ?? 0);
      amountMap.set(key, { amount, count: row._count._all });
    }

    for (const row of installmentRows) {
      const key = String(row.categoryId);
      const amount = row._sum.originalAmount?.toNumber() ?? 0;
      const existing = amountMap.get(key);
      amountMap.set(key, {
        amount: (existing?.amount ?? 0) + amount,
        count: (existing?.count ?? 0) + row._count._all
      });
    }

    // 나눠 등록한 결제: 금액은 항목 단위로 더하고, 건수는 (결제, 카테고리) 쌍마다 1건으로 센다.
    const countedPayments = new Set<string>();
    for (const row of splitRows) {
      const key = String(row.categoryId);
      const countKey = `${row.paymentKey}|${key}`;
      const isNewPaymentCategory = !countedPayments.has(countKey);
      countedPayments.add(countKey);
      const existing = amountMap.get(key);
      amountMap.set(key, {
        amount: (existing?.amount ?? 0) + row.amount,
        count: (existing?.count ?? 0) + (isNewPaymentCategory ? 1 : 0)
      });
    }

    const allCategoryIds = Array.from(amountMap.keys()).map((id) => BigInt(id));
    const categories = allCategoryIds.length
      ? await this.prisma.category.findMany({
          where: { categoryId: { in: allCategoryIds } },
          select: { categoryId: true, categoryName: true, iconId: true }
        })
      : [];
    const categoryMap = new Map(categories.map((c) => [String(c.categoryId), c]));

    return Array.from(amountMap.entries())
      .map(([catId, { amount, count }]) => ({
        categoryId: BigInt(catId),
        amount: new Prisma.Decimal(amount),
        transactionCount: count,
        category: categoryMap.get(catId) ?? null
      }))
      .sort((a, b) => b.amount.toNumber() - a.amount.toNumber());
  }
}
