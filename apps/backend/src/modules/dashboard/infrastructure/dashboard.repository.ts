import { Injectable } from "@nestjs/common";
import { TransactionType } from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";

// 계좌이동 전용 카테고리명. transfer.repository.ts와 동일한 값이다.
// transferGroupId(2026-09-02 마이그레이션으로 추가)가 채워진 거래는 그 값으로 판별하고,
// 그 이전에 생성된 레거시 계좌이동 거래는 transferGroupId가 없으므로 카테고리명으로 함께 걸러낸다.
// 프론트 entities/transaction/lib/isTransfer.ts의 판별 기준과 맞춰야 한다.
const TRANSFER_CATEGORY_NAME = "계좌금액이동";

export interface AssetSummaryData {
  total_asset_amount: number;
  account_count: number;
  card_count: number;
  active_card_count: number;
}

export interface SpendingSummaryData {
  income_amount: number;
  expense_amount: number;
  card_expense_amount: number;
  net_amount: number;
  transaction_count: number;
}

export interface CashExpenseForecastAmounts {
  account_checked_expense_amount: number;
  card_expense_amount: number;
}

export interface RecentTransactionData {
  transaction_id: number;
  wallet_type: string;
  wallet_id: number;
  wallet_name: string;
  wallet_deleted: boolean;
  category_id: number;
  category_name: string;
  transaction_type: string;
  amount: number;
  interest: number;
  memo: string | null;
  transaction_date: string;
  auto_registered_yn: boolean;
  /** 나눠 등록 여부(#461). 할부 회차 거래는 소속 할부의 나눔 여부이다. */
  category_split_yn: boolean;
  /** 나눈 결제의 표시 이름(#461). 없으면 null이며 화면은 대표 카테고리명(category_name)을 표시한다. */
  split_display_name: string | null;
  created_at: string;
  updated_at: string;
  installment_seq: number | null;
  installment_total_count: number | null;
  installment_original_amount: number | null;
}

@Injectable()
export class DashboardRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getUser(userId: bigint): Promise<{ userId: bigint; nickname: string } | null> {
    return this.prisma.user.findFirst({
      where: { userId },
      select: { userId: true, nickname: true }
    });
  }

  async getAssetSummary(userId: bigint): Promise<AssetSummaryData> {
    const [accounts, cards] = await Promise.all([
      this.prisma.account.findMany({
        where: { userId },
        select: { currentBalance: true }
      }),
      this.prisma.card.findMany({
        where: { userId },
        select: { useYn: true }
      })
    ]);

    const total_asset_amount = accounts.reduce((sum, a) => sum + a.currentBalance.toNumber(), 0);

    return {
      total_asset_amount,
      account_count: accounts.length,
      card_count: cards.length,
      active_card_count: cards.filter((c) => c.useYn).length
    };
  }

  async getSpendingSummary(
    userId: bigint,
    startDate: Date,
    endDate: Date
  ): Promise<SpendingSummaryData> {
    const baseWhere = {
      userId,
      deletedYn: false,
      transactionDate: { gte: startDate, lte: endDate },
      category: {
        categoryUserSettings: {
          none: {
            userId,
            includeInStatistics: false
          }
        }
      }
    };

    const [incomeResult, expenseResult, cardExpenseResult] = await Promise.all([
      this.prisma.transaction.aggregate({
        where: { ...baseWhere, transactionType: TransactionType.INCOME },
        _sum: { amount: true },
        _count: { transactionId: true }
      }),
      this.prisma.transaction.aggregate({
        where: { ...baseWhere, transactionType: TransactionType.EXPENSE },
        _sum: { amount: true },
        _count: { transactionId: true }
      }),
      this.prisma.transaction.aggregate({
        where: { ...baseWhere, transactionType: TransactionType.EXPENSE, walletType: "CARD" },
        _sum: { amount: true }
      })
    ]);

    const income_amount = incomeResult._sum.amount?.toNumber() ?? 0;
    const expense_amount = expenseResult._sum.amount?.toNumber() ?? 0;
    const card_expense_amount = cardExpenseResult._sum.amount?.toNumber() ?? 0;
    const transaction_count =
      incomeResult._count.transactionId + expenseResult._count.transactionId;

    return {
      income_amount,
      expense_amount,
      card_expense_amount,
      net_amount: income_amount - expense_amount,
      transaction_count
    };
  }

  // "n월 현금 지출 예상 금액"(대시보드API.md cash_expense_forecast) 집계.
  // 소비 요약과 달리 카테고리 통계 제외 설정을 적용하지 않는다.
  async getCashExpenseForecastAmounts(
    userId: bigint,
    startDate: Date,
    endDate: Date
  ): Promise<CashExpenseForecastAmounts> {
    const baseWhere = {
      userId,
      deletedYn: false,
      transactionType: TransactionType.EXPENSE,
      transactionDate: { gte: startDate, lte: endDate }
    };

    const [accountResult, cardResult] = await Promise.all([
      // 계좌는 체크된 지출만 합산한다. 계좌이동도 보내는 쪽(EXPENSE)이 체크되어 있으면 포함하며,
      // 받는 쪽(INCOME)은 지출 조건에서 걸러지고 체크하지 않은 계좌이동은 체크 조건에서 걸러진다.
      this.prisma.transaction.aggregate({
        where: { ...baseWhere, walletType: "ACCOUNT", nextMonthCashYn: true },
        _sum: { amount: true }
      }),
      // 카드는 할부 회차를 포함한 월별 거래 전체를 합산하며, 할부 이자도 청구액에 포함한다.
      this.prisma.transaction.aggregate({
        where: {
          ...baseWhere,
          walletType: "CARD",
          transferGroupId: null,
          category: { categoryName: { not: TRANSFER_CATEGORY_NAME } }
        },
        _sum: { amount: true, interest: true }
      })
    ]);

    return {
      account_checked_expense_amount: accountResult._sum.amount?.toNumber() ?? 0,
      card_expense_amount:
        (cardResult._sum.amount?.toNumber() ?? 0) + Number(cardResult._sum.interest ?? 0)
    };
  }

  async getRecentTransactions(
    userId: bigint,
    limit: number,
    today: Date
  ): Promise<RecentTransactionData[]> {
    const transactions = await this.prisma.transaction.findMany({
      where: {
        userId,
        deletedYn: false,
        transactionDate: { lte: today },
        // 자동등록 거래(auto_registered_yn=true)는 날짜와 무관하게 최근 내역에서 제외한다(#462).
        // limit 적용 전에 쿼리 단계에서 걸러야 표시 개수가 줄지 않는다.
        autoRegisteredYn: false,
        // 할부의 실제 구매(1회차)는 최근 발생한 거래이므로 표시하되, 아직 발생하지 않은
        // 이후 회차(미래 청구분)는 최근내역에서 제외한다.
        OR: [{ installmentId: null }, { installmentSeq: 1 }],
        // 계좌이동 거래는 여러 계좌를 섞어 보여주는 "최근 내역"에는 노출하지 않는다
        // (지갑별 거래내역에서만 노출). 쿼리 단계에서 제외해야 limit(6)이 항상 채워진다 —
        // 응답을 받은 뒤 클라이언트에서 걸러내면 표시 개수가 limit보다 줄어들 수 있다.
        transferGroupId: null,
        category: { categoryName: { not: TRANSFER_CATEGORY_NAME } }
      },
      include: { category: true, cardInstallment: true },
      orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
      take: limit
    });

    const accountIds = transactions
      .filter((t) => t.walletType === "ACCOUNT")
      .map((t) => t.walletId);
    const cardIds = transactions.filter((t) => t.walletType === "CARD").map((t) => t.walletId);

    const [accounts, cards] = await Promise.all([
      accountIds.length > 0
        ? this.prisma.account.findMany({
            where: { accountId: { in: accountIds } },
            select: { accountId: true, accountName: true, deletedYn: true }
          })
        : [],
      cardIds.length > 0
        ? this.prisma.card.findMany({
            where: { cardId: { in: cardIds } },
            select: { cardId: true, cardName: true, deletedYn: true }
          })
        : []
    ]);

    const accountMap = new Map(accounts.map((a) => [String(a.accountId), a.accountName]));
    const accountDeletedMap = new Map(accounts.map((a) => [String(a.accountId), a.deletedYn]));
    const cardMap = new Map(cards.map((c) => [String(c.cardId), c.cardName]));
    const cardDeletedMap = new Map(cards.map((c) => [String(c.cardId), c.deletedYn]));

    return transactions.map((t) => ({
      transaction_id: Number(t.transactionId),
      wallet_type: t.walletType,
      wallet_id: Number(t.walletId),
      wallet_name:
        t.walletType === "ACCOUNT"
          ? (accountMap.get(String(t.walletId)) ?? "")
          : (cardMap.get(String(t.walletId)) ?? ""),
      wallet_deleted:
        t.walletType === "ACCOUNT"
          ? (accountDeletedMap.get(String(t.walletId)) ?? false)
          : (cardDeletedMap.get(String(t.walletId)) ?? false),
      category_id: Number(t.categoryId),
      category_name: t.category.categoryName,
      transaction_type: t.transactionType,
      amount: t.amount.toNumber(),
      interest: t.interest,
      memo: t.memo,
      transaction_date: t.transactionDate.toISOString().split("T")[0],
      auto_registered_yn: t.autoRegisteredYn,
      category_split_yn: t.installmentId
        ? (t.cardInstallment?.categorySplitYn ?? false)
        : t.categorySplitYn,
      split_display_name: t.installmentId
        ? (t.cardInstallment?.splitDisplayName ?? null)
        : t.splitDisplayName,
      created_at: t.createdAt.toISOString(),
      updated_at: t.updatedAt.toISOString(),
      installment_seq: t.installmentSeq ?? null,
      installment_total_count: t.installmentTotalCount ?? null,
      installment_original_amount: t.cardInstallment?.originalAmount.toNumber() ?? null
    }));
  }

  async getLastSyncedAt(userId: bigint): Promise<string | null> {
    const syncClient = await this.prisma.syncClient.findFirst({
      where: { userId },
      orderBy: { lastSyncedAt: "desc" },
      select: { lastSyncedAt: true }
    });
    return syncClient?.lastSyncedAt?.toISOString() ?? null;
  }
}
