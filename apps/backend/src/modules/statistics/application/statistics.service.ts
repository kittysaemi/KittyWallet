import { HttpStatus, Injectable } from "@nestjs/common";
import { Prisma, TransactionType, WalletType } from "@prisma/client";
import { AppException } from "../../../common/exceptions/app.exception";
import { getTodayInTimezone } from "../../../common/utils/date.util";
import { resolveTimezoneSetting } from "../../settings/domain/settings-policy";
import {
  StatisticsRepository,
  TransactionTypeAmountGroup,
  WalletCategoryGroup
} from "../infrastructure/statistics.repository";

interface BaseStatisticsCommand {
  userId: bigint;
  walletType?: string;
  walletId?: bigint;
}

interface GetMonthlyStatisticsCommand extends BaseStatisticsCommand {
  month?: string;
}

interface GetCategoryStatisticsCommand extends BaseStatisticsCommand {
  startDate: string;
  endDate: string;
  transactionType?: string;
  limit: number;
}

interface GetPeriodStatisticsCommand extends BaseStatisticsCommand {
  startDate: string;
  endDate: string;
  groupBy?: string;
}

interface GetVisualizationCommand extends BaseStatisticsCommand {
  month?: string;
  transactionType?: string;
}

interface GetCategoryExpenseStatisticsCommand {
  userId: bigint;
  periodType: "all" | "year" | "month";
  year?: string;
  month?: string;
  walletType?: string;
  walletId?: bigint;
}

interface AmountSummary {
  incomeAmount: number;
  expenseAmount: number;
  transactionCount: number;
}

@Injectable()
export class StatisticsService {
  constructor(private readonly statisticsRepository: StatisticsRepository) {}

  // 오늘 이후 날짜의 할부가 아닌 거래는 통계에서 제외한다(#443). 오늘은 사용자 설정 timezone
  // 기준이며, 조회할 때마다 판단하므로 해당 날짜가 되면 별도 처리 없이 집계된다.
  private async resolveVisibleUntil(userId: bigint): Promise<Date> {
    const timezone = resolveTimezoneSetting(
      await this.statisticsRepository.getUserTimezoneSetting(userId)
    );
    return new Date(`${getTodayInTimezone(timezone)}T00:00:00.000Z`);
  }

  async getMonthlyStatistics(command: GetMonthlyStatisticsCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const month = command.month ?? getTodayInTimezone().slice(0, 7);
    const { startDate, endDate } = this.parseMonth(month);
    const condition = {
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    };

    const [summaryGroups, dailyGroups] = await Promise.all([
      this.statisticsRepository.groupAmountsByTransactionType(condition),
      this.statisticsRepository.groupDailyAmountsByTransactionType(condition)
    ]);
    const summary = this.summarizeTransactionTypeGroups(summaryGroups);
    const dailyMap = new Map<string, AmountSummary>();

    for (const group of dailyGroups) {
      const dateKey = this.formatDate(group.transactionDate);
      const current = dailyMap.get(dateKey) ?? this.emptySummary();
      this.addToSummary(current, group);
      dailyMap.set(dateKey, current);
    }

    return {
      month,
      wallet_type: command.walletType ?? null,
      income_amount: summary.incomeAmount,
      expense_amount: summary.expenseAmount,
      net_amount: summary.incomeAmount - summary.expenseAmount,
      transaction_count: summary.transactionCount,
      daily_items: Array.from(dailyMap.entries()).map(([date, item]) => ({
        date,
        income_amount: item.incomeAmount,
        expense_amount: item.expenseAmount,
        transaction_count: item.transactionCount
      }))
    };
  }

  async getCategoryStatistics(command: GetCategoryStatisticsCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const { startDate, endDate } = this.parseDateRange(command.startDate, command.endDate);
    const transactionType = this.toTransactionType(command.transactionType ?? "EXPENSE");
    this.validateWalletTransactionType(command.walletType, transactionType);

    const useInstallmentOrigin = transactionType === TransactionType.EXPENSE;
    const condition = {
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      transactionType,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    };
    const groups = useInstallmentOrigin
      ? await this.statisticsRepository.groupCategoryAmountsByInstallmentOrigin(condition)
      : await this.statisticsRepository.groupAmountsByCategory(condition);
    const limitedGroups = groups.slice(0, command.limit);
    const totalAmount = groups.reduce((sum, group) => sum + this.toNumber(group.amount), 0);

    return {
      start_date: command.startDate,
      end_date: command.endDate,
      total_amount: totalAmount,
      items: limitedGroups.map((group) => {
        const amount = this.toNumber(group.amount);
        return {
          category_id: Number(group.categoryId),
          category_name: group.category?.categoryName ?? "",
          icon_id: group.category ? Number(group.category.iconId) : null,
          amount,
          transaction_count: group.transactionCount,
          ratio: totalAmount > 0 ? Math.round((amount / totalAmount) * 10000) / 100 : 0
        };
      })
    };
  }

  async getPeriodStatistics(command: GetPeriodStatisticsCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const { startDate, endDate } = this.parseDateRange(command.startDate, command.endDate);
    const groupBy = command.groupBy ?? "DAY";
    const dailyGroups = await this.statisticsRepository.groupDailyAmountsByTransactionType({
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    });
    const summary = this.summarizeTransactionTypeGroups(dailyGroups);
    const itemMap = new Map<string, AmountSummary>();

    for (const group of dailyGroups) {
      const period =
        groupBy === "MONTH"
          ? this.formatMonth(group.transactionDate)
          : this.formatDate(group.transactionDate);
      const current = itemMap.get(period) ?? this.emptySummary();
      this.addToSummary(current, group);
      itemMap.set(period, current);
    }

    return {
      start_date: command.startDate,
      end_date: command.endDate,
      income_amount: summary.incomeAmount,
      expense_amount: summary.expenseAmount,
      net_amount: summary.incomeAmount - summary.expenseAmount,
      items: Array.from(itemMap.entries()).map(([period, item]) => ({
        period,
        income_amount: item.incomeAmount,
        expense_amount: item.expenseAmount,
        transaction_count: item.transactionCount
      }))
    };
  }

  async getSummaryStatistics(command: GetVisualizationCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const month = command.month ?? getTodayInTimezone().slice(0, 7);
    const { startDate, endDate } = this.parseMonth(month);
    const condition = {
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    };

    const [summaryGroups, categoryGroups] = await Promise.all([
      this.statisticsRepository.groupAmountsByTransactionType(condition),
      this.statisticsRepository.groupAmountsByCategory({
        ...condition,
        transactionType: TransactionType.EXPENSE
      })
    ]);
    const summary = this.summarizeTransactionTypeGroups(summaryGroups);
    const topCategoryGroup = categoryGroups[0] ?? null;

    return {
      month,
      income_amount: summary.incomeAmount,
      expense_amount: summary.expenseAmount,
      net_amount: summary.incomeAmount - summary.expenseAmount,
      transaction_count: summary.transactionCount,
      top_category: topCategoryGroup
        ? {
            category_id: Number(topCategoryGroup.categoryId),
            category_name: topCategoryGroup.category?.categoryName ?? "",
            icon_id: topCategoryGroup.category ? Number(topCategoryGroup.category.iconId) : null,
            amount: this.toNumber(topCategoryGroup.amount)
          }
        : null
    };
  }

  async getCategoryTopStatistics(command: GetVisualizationCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const month = command.month ?? getTodayInTimezone().slice(0, 7);
    const { startDate, endDate } = this.parseMonth(month);
    const isIncome = command.transactionType === "INCOME";
    const txType = isIncome ? TransactionType.INCOME : TransactionType.EXPENSE;
    const condition = {
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId,
      transactionType: txType
    };
    // 지출 Top 5는 카테고리별 지출 통계와 같은 구매일 원금 1회 기준(항목 단위)으로 집계한다(#461).
    // 수입 Top 5는 기존 수입 거래 기준을 유지한다.
    const groups = isIncome
      ? await this.statisticsRepository.groupAmountsByCategory(condition)
      : await this.statisticsRepository.groupCategoryAmountsByInstallmentOrigin(condition);

    const totalAmount = groups.reduce((sum, g) => sum + this.toNumber(g.amount), 0);
    const top5 = groups.slice(0, 5);
    const othersAmount = groups.slice(5).reduce((sum, g) => sum + this.toNumber(g.amount), 0);

    const items = top5.map((g, i) => {
      const amount = this.toNumber(g.amount);
      return {
        rank: i + 1,
        category_id: Number(g.categoryId),
        category_name: g.category?.categoryName ?? "",
        icon_id: g.category ? Number(g.category.iconId) : null,
        amount,
        ratio: totalAmount > 0 ? Math.round((amount / totalAmount) * 10000) / 100 : 0
      };
    });

    if (othersAmount > 0) {
      items.push({
        rank: null as unknown as number,
        category_id: null as unknown as number,
        category_name: "기타",
        icon_id: null,
        amount: othersAmount,
        ratio: totalAmount > 0 ? Math.round((othersAmount / totalAmount) * 10000) / 100 : 0
      });
    }

    if (isIncome) {
      return { month, total_income: totalAmount, items };
    }
    return { month, total_expense: totalAmount, items };
  }

  async getCalendarStatistics(command: GetVisualizationCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const month = command.month ?? getTodayInTimezone().slice(0, 7);
    const { startDate, endDate } = this.parseMonth(month);
    // 달력 히트맵은 할부 회차를 매달 중복 집계하지 않고, 최초 구매일에 원금 기준으로 1회만 집계한다.
    // (카테고리 통계 #369와 동일한 2-pass 방식) 나눠 등록한 결제는 항목 금액을 구매일에 반영한다(#461).
    const dailyGroups = await this.statisticsRepository.groupDailyExpenseAmountsByInstallmentOrigin({
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId,
      transactionType: TransactionType.EXPENSE
    });

    const dailyMap = new Map<string, number>();
    for (const group of dailyGroups) {
      const dateKey = this.formatDate(group.transactionDate);
      dailyMap.set(dateKey, (dailyMap.get(dateKey) ?? 0) + this.toNumber(group.amount));
    }

    const dailyItems = Array.from(dailyMap.entries()).map(([date, expense_amount]) => ({
      date,
      expense_amount
    }));
    const maxDailyExpense = dailyItems.reduce((max, item) => Math.max(max, item.expense_amount), 0);

    return { month, max_daily_expense: maxDailyExpense, daily_items: dailyItems };
  }

  async getSankeyStatistics(command: GetVisualizationCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const month = command.month ?? getTodayInTimezone().slice(0, 7);
    const { startDate, endDate } = this.parseMonth(month);
    const condition = {
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    };

    // 지출 Sankey는 카테고리별 지출 통계와 같은 구매일 원금 1회 기준(항목 단위)으로 집계한다(#461).
    // 지갑 노드(crossGroups)와 카테고리 노드(categoryGroups)가 같은 기준이어야 링크 합이 일치한다.
    const [crossGroups, categoryGroups] = await Promise.all([
      this.statisticsRepository.groupExpensesByWalletAndCategory(condition),
      this.statisticsRepository.groupCategoryAmountsByInstallmentOrigin({
        ...condition,
        transactionType: TransactionType.EXPENSE
      })
    ]);

    if (crossGroups.length === 0) {
      return { month, total_expense: 0, nodes: [], links: [] };
    }

    const totalExpense = categoryGroups.reduce((sum, g) => sum + this.toNumber(g.amount), 0);

    const walletInfo = new Map<string, { name: string; value: number }>();
    for (const g of crossGroups) {
      const key = `w_${String(g.walletId)}`;
      const existing = walletInfo.get(key);
      walletInfo.set(key, {
        name: g.walletName,
        value: (existing?.value ?? 0) + this.toNumber(g.amount)
      });
    }

    const categoryIds = new Set(categoryGroups.map((g) => String(g.categoryId)));

    const catTotals = new Map<string, number>();
    for (const g of crossGroups) {
      const catKey = String(g.categoryId);
      catTotals.set(catKey, (catTotals.get(catKey) ?? 0) + this.toNumber(g.amount));
    }

    const nodes = [
      { id: "total", name: "총 지출", value: totalExpense },
      ...Array.from(walletInfo.entries()).map(([id, info]) => ({
        id,
        name: info.name,
        value: info.value
      })),
      ...categoryGroups.map((g) => ({
        id: `cat_${g.categoryId}`,
        name: g.category?.categoryName ?? "",
        value: catTotals.get(String(g.categoryId)) ?? 0
      }))
    ];

    const walletCatLinks = this.buildWalletCatLinks(crossGroups, categoryIds);

    const links = [
      ...Array.from(walletInfo.entries()).map(([id, info]) => ({
        source: "total",
        target: id,
        value: info.value
      })),
      ...walletCatLinks
    ];

    return { month, total_expense: totalExpense, nodes, links };
  }

  async getSankeyIncomeStatistics(command: GetVisualizationCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const month = command.month ?? getTodayInTimezone().slice(0, 7);
    const { startDate, endDate } = this.parseMonth(month);
    const condition = {
      userId: command.userId,
      visibleUntil,
      startDate,
      endDate,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    };

    const [crossGroups, categoryGroups] = await Promise.all([
      this.statisticsRepository.groupIncomesByWalletAndCategory(condition),
      this.statisticsRepository.groupAmountsByCategory({
        ...condition,
        transactionType: TransactionType.INCOME
      })
    ]);

    if (crossGroups.length === 0) {
      return { month, total_income: 0, nodes: [], links: [] };
    }

    const walletInfo = new Map<string, { name: string; value: number }>();
    for (const g of crossGroups) {
      const key = `w_${String(g.walletId)}`;
      const existing = walletInfo.get(key);
      walletInfo.set(key, {
        name: g.walletName,
        value: (existing?.value ?? 0) + this.toNumber(g.amount)
      });
    }

    const catTotals = new Map<string, number>();
    for (const g of crossGroups) {
      const catKey = String(g.categoryId);
      catTotals.set(catKey, (catTotals.get(catKey) ?? 0) + this.toNumber(g.amount));
    }

    // categoryGroups로 total 집계, 없으면 crossGroups 합산으로 fallback
    const totalIncome = categoryGroups.length > 0
      ? categoryGroups.reduce((sum, g) => sum + this.toNumber(g.amount), 0)
      : Array.from(catTotals.values()).reduce((sum, v) => sum + v, 0);

    if (totalIncome === 0) {
      return { month, total_income: 0, nodes: [], links: [] };
    }

    const categoryIds = new Set(categoryGroups.map((g) => String(g.categoryId)));

    // categoryGroups가 비어 있으면 crossGroups에서 카테고리 목록을 구성
    const effectiveCategoryEntries = categoryGroups.length > 0
      ? categoryGroups.map((g) => ({
          id: `cat_${g.categoryId}`,
          name: g.category?.categoryName ?? "",
          value: catTotals.get(String(g.categoryId)) ?? 0
        }))
      : Array.from(catTotals.entries())
          .filter(([, v]) => v > 0)
          .map(([catKey, value]) => {
            const catGroup = crossGroups.find((g) => String(g.categoryId) === catKey);
            return {
              id: `cat_${catKey}`,
              name: catGroup?.category?.categoryName ?? "",
              value
            };
          });

    const nodes = [
      { id: "total", name: "총 수입", value: totalIncome },
      ...Array.from(walletInfo.entries()).map(([id, info]) => ({
        id,
        name: info.name,
        value: info.value
      })),
      ...effectiveCategoryEntries
    ];

    // categoryIds가 비어 있으면 catTotals 키로 대체
    const effectiveCategoryIds = categoryIds.size > 0
      ? categoryIds
      : new Set(Array.from(catTotals.keys()));

    const walletCatLinks = this.buildWalletCatLinks(crossGroups, effectiveCategoryIds);

    const links = [
      ...Array.from(walletInfo.entries()).map(([id, info]) => ({
        source: "total",
        target: id,
        value: info.value
      })),
      ...walletCatLinks
    ];

    return { month, total_income: totalIncome, nodes, links };
  }

  async getCategoryExpenseStatistics(command: GetCategoryExpenseStatisticsCommand) {
    const visibleUntil = await this.resolveVisibleUntil(command.userId);
    const condition = this.buildCategoryExpenseCondition(command, visibleUntil);
    const groups = await this.statisticsRepository.groupCategoryAmountsByInstallmentOrigin(condition);
    const totalAmount = groups.reduce((sum, g) => sum + this.toNumber(g.amount), 0);

    return {
      period_type: command.periodType,
      total_amount: totalAmount,
      items: groups.map((g) => {
        const amount = this.toNumber(g.amount);
        return {
          category_id: Number(g.categoryId),
          category_name: g.category?.categoryName ?? "",
          icon_id: g.category ? Number(g.category.iconId) : null,
          amount,
          transaction_count: g.transactionCount,
          ratio: totalAmount > 0 ? Math.round((amount / totalAmount) * 10000) / 100 : 0
        };
      })
    };
  }

  private buildCategoryExpenseCondition(
    command: GetCategoryExpenseStatisticsCommand,
    visibleUntil: Date
  ) {
    const base = {
      userId: command.userId,
      visibleUntil,
      transactionType: TransactionType.EXPENSE,
      walletType: this.toWalletType(command.walletType),
      walletId: command.walletId
    };
    if (command.periodType === "month") {
      if (!command.month) this.throwInvalidParameter();
      const { startDate, endDate } = this.parseMonth(command.month);
      return { ...base, startDate, endDate };
    }
    if (command.periodType === "year") {
      if (!command.year) this.throwInvalidParameter();
      const { startDate, endDate } = this.parseYear(command.year);
      return { ...base, startDate, endDate };
    }
    return base;
  }

  private parseYear(year: string): { startDate: Date; endDate: Date } {
    const match = /^(\d{4})$/.exec(year);
    if (!match) this.throwInvalidParameter();
    const y = Number(match[1]);
    return {
      startDate: new Date(Date.UTC(y, 0, 1)),
      endDate: new Date(Date.UTC(y, 11, 31, 23, 59, 59, 999))
    };
  }

  private buildWalletCatLinks(
    crossGroups: WalletCategoryGroup[],
    categoryIds: Set<string>
  ): { source: string; target: string; value: number }[] {
    const linkMap = new Map<string, number>();

    for (const g of crossGroups) {
      const walletKey = `w_${String(g.walletId)}`;
      const catKey = String(g.categoryId);
      const amount = this.toNumber(g.amount);

      if (categoryIds.has(catKey)) {
        const key = `${walletKey}|cat_${catKey}`;
        linkMap.set(key, (linkMap.get(key) ?? 0) + amount);
      }
    }

    return Array.from(linkMap.entries()).map(([key, value]) => {
      const [source, target] = key.split("|");
      return { source, target, value };
    });
  }

  private summarizeTransactionTypeGroups(groups: TransactionTypeAmountGroup[]): AmountSummary {
    const summary = this.emptySummary();
    for (const group of groups) {
      this.addToSummary(summary, group);
    }
    return summary;
  }

  private addToSummary(summary: AmountSummary, group: TransactionTypeAmountGroup): void {
    const amount = this.toNumber(group.amount);
    if (group.transactionType === "INCOME") {
      summary.incomeAmount += amount;
    } else {
      summary.expenseAmount += amount;
    }
    summary.transactionCount += group.transactionCount;
  }

  private emptySummary(): AmountSummary {
    return { incomeAmount: 0, expenseAmount: 0, transactionCount: 0 };
  }

  private parseMonth(month: string): { startDate: Date; endDate: Date } {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (!match) {
      this.throwInvalidParameter();
    }
    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    if (monthIndex < 0 || monthIndex > 11) {
      this.throwInvalidParameter();
    }
    return {
      startDate: new Date(Date.UTC(year, monthIndex, 1)),
      endDate: new Date(Date.UTC(year, monthIndex + 1, 0))
    };
  }

  private parseDateRange(
    startDateValue: string,
    endDateValue: string
  ): { startDate: Date; endDate: Date } {
    const startDate = this.parseDate(startDateValue);
    const endDate = this.parseDate(endDateValue);
    if (startDate > endDate) {
      this.throwInvalidParameter();
    }
    return { startDate, endDate };
  }

  private parseDate(value: string): Date {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      this.throwInvalidParameter();
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || this.formatDate(date) !== value) {
      this.throwInvalidParameter();
    }
    return date;
  }

  private toWalletType(walletType?: string): WalletType | undefined {
    return walletType as WalletType | undefined;
  }

  private toTransactionType(transactionType: string): TransactionType {
    return transactionType as TransactionType;
  }

  private validateWalletTransactionType(
    walletType: string | undefined,
    transactionType: TransactionType
  ): void {
    if (walletType === "CARD" && transactionType === "INCOME") {
      this.throwInvalidParameter();
    }
  }

  private toNumber(value: Prisma.Decimal | null): number {
    return value ? value.toNumber() : 0;
  }

  private formatDate(date: Date): string {
    return date.toISOString().split("T")[0];
  }

  private formatMonth(date: Date): string {
    return date.toISOString().slice(0, 7);
  }

  private throwInvalidParameter(): never {
    throw new AppException(
      "STAT_002",
      "Invalid statistics query parameter.",
      HttpStatus.BAD_REQUEST
    );
  }
}
