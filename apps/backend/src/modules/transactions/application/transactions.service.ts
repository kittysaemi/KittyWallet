import { HttpStatus, Injectable } from "@nestjs/common";
import { Prisma, TransactionType, WalletType } from "@prisma/client";
import { AppException } from "../../../common/exceptions/app.exception";
import { getTodayInTimezone } from "../../../common/utils/date.util";
import { resolveTimezoneSetting } from "../../settings/domain/settings-policy";
import { BalanceViolationError, TransferGroupMismatchError } from "../domain/errors";
import {
  AccountBalanceTransaction,
  CreateInstallmentInput,
  FindTransactionsCondition,
  TransactionWithInstallment,
  TransactionsRepository
} from "../infrastructure/transactions.repository";

export interface UpdateTransactionResult {
  transaction_id: number;
  wallet_type: string;
  wallet_id: number;
  transaction_type: string;
  amount: number;
  transaction_date: string;
  updated_at: string;
}

export interface DeleteTransactionResult {
  transaction_id: number;
  deleted_yn: boolean;
  updated_at: string;
}

interface UpdateTransactionCommand {
  transactionId: bigint;
  userId: bigint;
  walletType?: string;
  walletId?: number;
  categoryId?: number;
  transactionType?: string;
  amount?: number;
  memo?: string | null;
  transactionDate?: string;
  interest?: number;
  nextMonthCashYn?: boolean;
  fixedExpenseYn?: boolean;
  timezone?: string;
}

interface GetTransactionsCommand {
  userId: bigint;
  startDate?: string;
  endDate?: string;
  keyword?: string;
  walletType?: string;
  walletId?: number;
  categoryId?: number;
  // 다중 선택 필터(#353). 지정되면 단일 값 필터보다 우선한다.
  categoryIds?: number[];
  walletRefs?: Array<{ walletType: "ACCOUNT" | "CARD"; walletId: number }>;
  excludeInstallment?: boolean;
  transactionType?: string;
  page: number;
  limit: number;
  sort: string;
}

interface CreateTransactionCommand {
  userId: bigint;
  walletType: "ACCOUNT" | "CARD";
  walletId: bigint;
  categoryId: bigint;
  transactionType: "INCOME" | "EXPENSE";
  amount: number;
  memo?: string;
  transactionDate: string;
  timezone?: string;
  installmentMonths?: number;
  nextMonthCashYn?: boolean;
  fixedExpenseYn?: boolean;
  syncClientId?: bigint;
  clientTempId?: string;
}

interface BalanceCandidate {
  transactionId?: bigint;
  transactionType: "INCOME" | "EXPENSE";
  amount: number;
  transactionDate: Date;
}

export interface TransactionItem {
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
  next_month_cash_yn: boolean;
  fixed_expense_yn: boolean;
  /** 카드 고정지출 예약 작업이 자동으로 생성한 거래인지 여부. */
  auto_registered_yn: boolean;
  created_at: string;
  updated_at: string;
  installment_id?: number | null;
  installment_seq?: number | null;
  installment_total_count?: number | null;
  installment_original_amount?: number | null;
  transfer_group_id: string | null;
}

export interface InstallmentItem {
  transaction_id: number;
  installment_seq: number;
  amount: number;
  interest: number;
  transaction_date: string;
}

export interface InstallmentInfo {
  original_amount: number;
  current_total_amount: number;
  remaining_amount: number;
  total_interest: number;
  installment_months: number;
  purchase_date: string;
  installment_items: InstallmentItem[];
}

export interface TransactionDetailItem extends TransactionItem {
  installment_info?: InstallmentInfo | null;
}

export interface InstallmentTransactionItem {
  transaction_id: number;
  installment_seq: number;
  amount: number;
  transaction_date: string;
}

export interface CreateTransactionResult {
  transaction_id: number;
  updated_at: string;
  synced_at: string | null;
  installment_id?: number;
  transactions?: InstallmentTransactionItem[];
}

// "n월 현금 동일 사용"(next_month_cash_yn)은 계좌 지출 거래에만 저장할 수 있다(거래정책 3장).
function isNextMonthCashEligible(walletType: string, transactionType: string): boolean {
  return walletType === "ACCOUNT" && transactionType === "EXPENSE";
}

// "고정지출"(fixed_expense_yn)은 카드 일시불 지출 거래에만 저장할 수 있다(거래정책 3장).
function isFixedExpenseEligible(
  walletType: string,
  transactionType: string,
  isInstallment: boolean
): boolean {
  return walletType === "CARD" && transactionType === "EXPENSE" && !isInstallment;
}

@Injectable()
export class TransactionsService {
  constructor(private readonly transactionsRepository: TransactionsRepository) {}

  async updateTransaction(command: UpdateTransactionCommand): Promise<UpdateTransactionResult> {
    const existing = await this.transactionsRepository.findById(
      command.transactionId,
      command.userId
    );
    if (!existing) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }

    if (existing.transferGroupId) {
      const error = new TransferGroupMismatchError();
      throw new AppException("TRANSFER_005", error.message, HttpStatus.CONFLICT);
    }

    if (existing.walletType === "ACCOUNT") {
      const account = await this.transactionsRepository.findOwnedAccount(
        existing.walletId,
        command.userId
      );
      if (account?.deletedYn) {
        throw new AppException(
          "WALLET_001",
          "삭제된 지갑의 거래는 수정할 수 없습니다.",
          HttpStatus.BAD_REQUEST
        );
      }
    } else {
      const card = await this.transactionsRepository.findOwnedCard(
        existing.walletId,
        command.userId
      );
      if (card?.deletedYn) {
        throw new AppException(
          "WALLET_001",
          "삭제된 지갑의 거래는 수정할 수 없습니다.",
          HttpStatus.BAD_REQUEST
        );
      }
    }

    const hasUpdate =
      command.walletType !== undefined ||
      command.walletId !== undefined ||
      command.categoryId !== undefined ||
      command.transactionType !== undefined ||
      command.amount !== undefined ||
      command.memo !== undefined ||
      command.transactionDate !== undefined ||
      command.interest !== undefined ||
      command.nextMonthCashYn !== undefined ||
      command.fixedExpenseYn !== undefined;
    if (!hasUpdate) {
      throw new AppException(
        "VALIDATION_001",
        "수정 가능한 필드가 없습니다.",
        HttpStatus.BAD_REQUEST
      );
    }

    const effWalletType = (command.walletType ?? existing.walletType) as "ACCOUNT" | "CARD";
    const effWalletId = command.walletId ? BigInt(command.walletId) : existing.walletId;
    const effTransactionType = (command.transactionType ?? existing.transactionType) as
      | "INCOME"
      | "EXPENSE";
    const effAmount = command.amount ?? existing.amount.toNumber();
    const effDate = command.transactionDate
      ? new Date(command.transactionDate)
      : existing.transactionDate;

    if (effTransactionType === "INCOME" && effWalletType === "CARD") {
      throw new AppException(
        "TX_007",
        "카드로 수입 거래를 저장할 수 없습니다.",
        HttpStatus.BAD_REQUEST
      );
    }

    const todayStr = getTodayInTimezone(command.timezone);
    if (command.transactionDate && command.transactionDate > todayStr) {
      throw new AppException("TX_001", "미래 날짜는 등록할 수 없습니다.", HttpStatus.BAD_REQUEST);
    }

    if (command.categoryId !== undefined) {
      const category = await this.transactionsRepository.findCategory(
        BigInt(command.categoryId),
        command.userId
      );
      if (!category) {
        throw new AppException(
          "CATEGORY_002",
          "카테고리를 찾을 수 없습니다.",
          HttpStatus.NOT_FOUND
        );
      }
    }

    if (effWalletType === "ACCOUNT") {
      const account = await this.transactionsRepository.findAccount(effWalletId, command.userId);
      if (!account) {
        throw new AppException("TX_003", "존재하지 않는 계좌입니다.", HttpStatus.NOT_FOUND);
      }
    } else if (effWalletType === "CARD") {
      const card = await this.transactionsRepository.findCard(effWalletId, command.userId);
      if (!card) {
        throw new AppException("TX_004", "존재하지 않는 카드입니다.", HttpStatus.NOT_FOUND);
      }
    }

    const balanceChanges: Array<{ accountId: bigint; delta: number }> = [];
    const oldWalletType = existing.walletType as "ACCOUNT" | "CARD";
    const oldWalletId = existing.walletId;
    const oldAmount = existing.amount.toNumber();
    const oldTransactionType = existing.transactionType as "INCOME" | "EXPENSE";

    if (oldWalletType === "ACCOUNT") {
      const restoreDelta = oldTransactionType === "INCOME" ? -oldAmount : oldAmount;
      const existingEntry = balanceChanges.find((c) => c.accountId === oldWalletId);
      if (existingEntry) {
        existingEntry.delta += restoreDelta;
      } else {
        balanceChanges.push({ accountId: oldWalletId, delta: restoreDelta });
      }
    }

    if (effWalletType === "ACCOUNT") {
      const applyDelta = effTransactionType === "INCOME" ? effAmount : -effAmount;
      const existingEntry = balanceChanges.find((c) => c.accountId === effWalletId);
      if (existingEntry) {
        existingEntry.delta += applyDelta;
      } else {
        balanceChanges.push({ accountId: effWalletId, delta: applyDelta });
      }
    }

    const needsBalanceValidation =
      effTransactionType === "EXPENSE" ||
      (effTransactionType === "INCOME" &&
        oldTransactionType === "INCOME" &&
        effWalletType === "ACCOUNT" &&
        (effAmount < oldAmount ||
          effDate > existing.transactionDate ||
          effWalletId !== oldWalletId));

    if (needsBalanceValidation) {
      const accountIdsToValidate = Array.from(
        new Set(balanceChanges.map((change) => change.accountId.toString()))
      ).map((accountId) => BigInt(accountId));

      await Promise.all(
        accountIdsToValidate.map((accountId) =>
          this.assertAccountDailyBalanceAllowed(command.userId, accountId, {
            excludeTransactionId: existing.transactionId,
            candidate:
              effWalletType === "ACCOUNT" && accountId === effWalletId
                ? {
                    transactionId: existing.transactionId,
                    transactionType: effTransactionType,
                    amount: effAmount,
                    transactionDate: effDate
                  }
                : undefined
          })
        )
      );
    }

    // "n월 현금 동일 사용"은 계좌 지출 거래에서만 의미가 있다. 수정 결과가 카드이거나 수입이면
    // 전달 여부와 무관하게 false로 되돌려, 대시보드 현금 지출 예상 집계에 잘못 남지 않게 한다.
    const nextMonthCashYn = isNextMonthCashEligible(effWalletType, effTransactionType)
      ? command.nextMonthCashYn
      : existing.nextMonthCashYn
        ? false
        : undefined;

    // "고정지출"도 같은 방식으로, 수정 결과가 카드 일시불 지출이 아니면 false로 되돌린다.
    const fixedExpenseYn = isFixedExpenseEligible(
      effWalletType,
      effTransactionType,
      existing.installmentId !== null
    )
      ? command.fixedExpenseYn
      : existing.fixedExpenseYn
        ? false
        : undefined;

    const updateData: Prisma.TransactionUpdateInput = {
      ...(effWalletType !== existing.walletType ? { walletType: effWalletType } : {}),
      ...(effWalletId !== existing.walletId ? { walletId: effWalletId } : {}),
      ...(command.categoryId !== undefined
        ? { category: { connect: { categoryId: BigInt(command.categoryId) } } }
        : {}),
      ...(effTransactionType !== existing.transactionType
        ? { transactionType: effTransactionType }
        : {}),
      ...(command.amount !== undefined ? { amount: command.amount } : {}),
      ...(command.memo !== undefined ? { memo: command.memo } : {}),
      ...(command.transactionDate !== undefined ? { transactionDate: effDate } : {}),
      ...(command.interest !== undefined ? { interest: command.interest } : {}),
      ...(nextMonthCashYn !== undefined ? { nextMonthCashYn } : {}),
      ...(fixedExpenseYn !== undefined ? { fixedExpenseYn } : {})
    };

    let updated;
    try {
      updated = await this.transactionsRepository.updateWithBalances(
        command.transactionId,
        updateData,
        balanceChanges
      );
    } catch (err) {
      if (err instanceof BalanceViolationError) {
        throw new AppException("ACCOUNT_004", err.message, HttpStatus.BAD_REQUEST);
      }
      throw err;
    }

    return {
      transaction_id: Number(updated.transactionId),
      wallet_type: updated.walletType,
      wallet_id: Number(updated.walletId),
      transaction_type: updated.transactionType,
      amount: updated.amount.toNumber(),
      transaction_date: updated.transactionDate.toISOString().split("T")[0],
      updated_at: updated.updatedAt.toISOString()
    };
  }

  async deleteTransaction(transactionId: bigint, userId: bigint): Promise<DeleteTransactionResult> {
    const existing = await this.transactionsRepository.findById(transactionId, userId);
    if (!existing) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }

    if (existing.transferGroupId) {
      const error = new TransferGroupMismatchError();
      throw new AppException("TRANSFER_005", error.message, HttpStatus.CONFLICT);
    }

    if (existing.installmentId) {
      await this.transactionsRepository.softDeleteInstallment(existing.installmentId, userId);
      return {
        transaction_id: Number(transactionId),
        deleted_yn: true,
        updated_at: new Date().toISOString()
      };
    }

    let balanceChange: { accountId: bigint; delta: number } | undefined;
    if (existing.walletType === "ACCOUNT") {
      const restoreDelta =
        existing.transactionType === "INCOME"
          ? -existing.amount.toNumber()
          : existing.amount.toNumber();
      balanceChange = { accountId: existing.walletId, delta: restoreDelta };

      if (existing.transactionType === "INCOME") {
        await this.assertAccountDailyBalanceAllowed(userId, existing.walletId, {
          excludeTransactionId: existing.transactionId
        });
      }
    }

    let deleted;
    try {
      deleted = await this.transactionsRepository.softDeleteWithBalance(transactionId, balanceChange);
    } catch (err) {
      if (err instanceof BalanceViolationError) {
        throw new AppException("ACCOUNT_004", err.message, HttpStatus.BAD_REQUEST);
      }
      throw err;
    }

    return {
      transaction_id: Number(deleted.transactionId),
      deleted_yn: true,
      updated_at: deleted.updatedAt.toISOString()
    };
  }

  async getTransactions(command: GetTransactionsCommand): Promise<{
    items: TransactionItem[];
    page: number;
    limit: number;
    total_count: number;
    period_summary: { total_expense: number } | null;
  }> {
    const hasWalletType = command.walletType !== undefined;
    const hasWalletId = command.walletId !== undefined;
    if (hasWalletType !== hasWalletId) {
      throw new AppException(
        "TX_006",
        "wallet_type과 wallet_id는 함께 전달해야 합니다.",
        HttpStatus.BAD_REQUEST
      );
    }

    // 오늘 이후 날짜의 할부가 아닌 거래는 목록·건수·카드 기간 사용액에서 제외한다(#443).
    // 오늘은 사용자 설정 timezone 기준이며, 조회할 때마다 판단하므로 해당 날짜가 되면 조회된다.
    const timezone = resolveTimezoneSetting(
      await this.transactionsRepository.getUserTimezoneSetting(command.userId)
    );
    const visibleUntil = new Date(`${getTodayInTimezone(timezone)}T00:00:00.000Z`);

    const condition: FindTransactionsCondition = {
      userId: command.userId,
      startDate: command.startDate ? new Date(command.startDate) : undefined,
      endDate: command.endDate ? new Date(command.endDate) : undefined,
      keyword: command.keyword,
      keywordWalletRefs: command.keyword
        ? await this.transactionsRepository.findWalletRefsByName(command.userId, command.keyword)
        : undefined,
      walletType: command.walletType as WalletType | undefined,
      walletId: command.walletId ? BigInt(command.walletId) : undefined,
      categoryId: command.categoryId ? BigInt(command.categoryId) : undefined,
      categoryIds: command.categoryIds?.map((id) => BigInt(id)),
      walletRefs: command.walletRefs?.map((ref) => ({
        walletType: ref.walletType as WalletType,
        walletId: BigInt(ref.walletId)
      })),
      excludeInstallment: command.excludeInstallment,
      transactionType: command.transactionType as TransactionType | undefined,
      visibleUntil
    };

    const orderBy = this.buildOrderBy(command.sort);

    // 카드 사용액 요약(period_summary)은 "카드 한 장"으로 좁혀졌을 때만 의미가 있다.
    // 다중 선택(wallet_ids)으로 지갑을 여러 개 고른 경우에는 합계의 의미가 모호하므로 null을 준다.
    const singleWallet =
      command.walletRefs !== undefined
        ? command.walletRefs.length === 1
          ? command.walletRefs[0]
          : undefined
        : command.walletType !== undefined && command.walletId !== undefined
          ? { walletType: command.walletType as "ACCOUNT" | "CARD", walletId: command.walletId }
          : undefined;
    const isCardFilter = singleWallet?.walletType === "CARD";

    const [transactions, total, cardExpense] = await Promise.all([
      this.transactionsRepository.findMany(condition, command.page, command.limit, orderBy),
      this.transactionsRepository.count(condition),
      // period_summary는 "그 카드의 기간 총 사용액"이라는 고정된 의미를 갖는 값이라
      // exclude_installment(목록에서 할부 거래만 감추는 보기 옵션)의 영향을 받지 않는다.
      isCardFilter
        ? this.transactionsRepository.sumCardExpense(
            command.userId,
            BigInt(singleWallet!.walletId),
            condition.startDate,
            condition.endDate,
            visibleUntil
          )
        : Promise.resolve(null)
    ]);

    const items = await this.attachWalletNames(transactions);
    const period_summary = isCardFilter ? { total_expense: cardExpense as number } : null;

    return { items, page: command.page, limit: command.limit, total_count: total, period_summary };
  }

  async getTransaction(transactionId: bigint, userId: bigint): Promise<TransactionDetailItem> {
    const transaction = await this.transactionsRepository.findById(transactionId, userId);
    if (!transaction) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }

    const [item] = await this.attachWalletNames([transaction]);
    const detail: TransactionDetailItem = { ...item };

    if (transaction.installmentId && transaction.cardInstallment) {
      const installmentTxs = await this.transactionsRepository.findInstallmentTransactions(
        transaction.installmentId,
        userId
      );
      const currentSeq = transaction.installmentSeq ?? 0;
      const currentTotalAmount = installmentTxs
        .filter((t) => (t.installmentSeq ?? 0) <= currentSeq)
        .reduce((sum, t) => sum + t.amount.toNumber(), 0);
      const remainingAmount = installmentTxs
        .filter((t) => (t.installmentSeq ?? 0) > currentSeq)
        .reduce((sum, t) => sum + t.amount.toNumber(), 0);
      const totalInterest = installmentTxs
        .filter((t) => (t.installmentSeq ?? 0) <= currentSeq)
        .reduce((sum, t) => sum + t.interest, 0);
      const installmentItems = installmentTxs.map((t) => ({
        transaction_id: Number(t.transactionId),
        installment_seq: t.installmentSeq!,
        amount: t.amount.toNumber(),
        interest: t.interest,
        transaction_date: t.transactionDate.toISOString().split("T")[0]
      }));
      detail.installment_id = Number(transaction.installmentId);
      detail.installment_info = {
        original_amount: transaction.cardInstallment.originalAmount.toNumber(),
        current_total_amount: currentTotalAmount,
        remaining_amount: remainingAmount,
        total_interest: totalInterest,
        installment_months: transaction.cardInstallment.installmentMonths,
        purchase_date: transaction.cardInstallment.purchaseDate.toISOString().split("T")[0],
        installment_items: installmentItems
      };
    }

    return detail;
  }

  async getRecentTransactions(
    userId: bigint,
    limit: number
  ): Promise<{ items: TransactionItem[] }> {
    const transactions = await this.transactionsRepository.findRecent(userId, limit);
    const items = await this.attachWalletNames(transactions);
    return { items };
  }

  private buildOrderBy(sort: string): Prisma.TransactionOrderByWithRelationInput[] {
    switch (sort) {
      case "transaction_date_asc":
        return [{ transactionDate: "asc" }, { createdAt: "asc" }];
      case "amount_desc":
        return [{ amount: "desc" }];
      case "amount_asc":
        return [{ amount: "asc" }];
      default:
        return [{ transactionDate: "desc" }, { createdAt: "desc" }];
    }
  }

  private async attachWalletNames(
    transactions: TransactionWithInstallment[]
  ): Promise<TransactionItem[]> {
    const accountIds = transactions
      .filter((t) => t.walletType === "ACCOUNT")
      .map((t) => t.walletId);
    const cardIds = transactions.filter((t) => t.walletType === "CARD").map((t) => t.walletId);

    const [accounts, cards] = await Promise.all([
      accountIds.length > 0 ? this.transactionsRepository.findAccountsByIds(accountIds) : [],
      cardIds.length > 0 ? this.transactionsRepository.findCardsByIds(cardIds) : []
    ]);

    const accountMap = new Map(
      accounts.map((a) => [String(a.accountId), { name: a.accountName, deleted: a.deletedYn }])
    );
    const cardMap = new Map(
      cards.map((c) => [String(c.cardId), { name: c.cardName, deleted: c.deletedYn || !c.useYn }])
    );

    return transactions.map((t) => this.toItem(t, accountMap, cardMap));
  }

  private toItem(
    t: TransactionWithInstallment,
    accountMap: Map<string, { name: string; deleted: boolean }>,
    cardMap: Map<string, { name: string; deleted: boolean }>
  ): TransactionItem {
    const wallet =
      t.walletType === "ACCOUNT"
        ? accountMap.get(String(t.walletId))
        : cardMap.get(String(t.walletId));

    return {
      transaction_id: Number(t.transactionId),
      wallet_type: t.walletType,
      wallet_id: Number(t.walletId),
      wallet_name: wallet?.name ?? "",
      wallet_deleted: wallet?.deleted ?? true,
      category_id: Number(t.categoryId),
      category_name: t.category.categoryName,
      transaction_type: t.transactionType,
      amount: t.amount.toNumber(),
      interest: t.interest,
      memo: t.memo,
      transaction_date: t.transactionDate.toISOString().split("T")[0],
      next_month_cash_yn: t.nextMonthCashYn,
      fixed_expense_yn: t.fixedExpenseYn,
      auto_registered_yn: t.autoRegisteredYn,
      created_at: t.createdAt.toISOString(),
      updated_at: t.updatedAt.toISOString(),
      ...(t.installmentId ? { installment_id: Number(t.installmentId) } : {}),
      installment_seq: t.installmentSeq ?? null,
      installment_total_count: t.installmentTotalCount ?? null,
      installment_original_amount: t.cardInstallment?.originalAmount.toNumber() ?? null,
      transfer_group_id: t.transferGroupId ?? null
    };
  }

  async createTransaction(command: CreateTransactionCommand): Promise<CreateTransactionResult> {
    if (command.transactionType === "INCOME" && command.walletType === "CARD") {
      throw new AppException(
        "TX_007",
        "카드로 수입 거래를 저장할 수 없습니다.",
        HttpStatus.BAD_REQUEST
      );
    }

    const todayStr = getTodayInTimezone(command.timezone);
    if (command.transactionDate > todayStr) {
      throw new AppException("TX_001", "미래 날짜는 등록할 수 없습니다.", HttpStatus.BAD_REQUEST);
    }

    const category = await this.transactionsRepository.findCategory(
      command.categoryId,
      command.userId
    );
    if (!category) {
      throw new AppException("CATEGORY_002", "카테고리를 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }

    const transactionDate = new Date(command.transactionDate);
    const now = new Date();

    if (command.walletType === "ACCOUNT") {
      const account = await this.transactionsRepository.findAccount(
        command.walletId,
        command.userId
      );
      if (!account) {
        throw new AppException("TX_003", "존재하지 않는 계좌입니다.", HttpStatus.NOT_FOUND);
      }

      if (command.transactionType === "EXPENSE") {
        await this.assertAccountDailyBalanceAllowed(command.userId, account.accountId, {
          candidate: {
            transactionType: command.transactionType,
            amount: command.amount,
            transactionDate
          }
        });
      }

      const balanceDelta = command.transactionType === "INCOME" ? command.amount : -command.amount;

      let transaction;
      try {
        transaction = await this.transactionsRepository.createWithAccountBalanceUpdate(
          {
            userId: command.userId,
            categoryId: command.categoryId,
            walletId: command.walletId,
            transactionType: command.transactionType,
            walletType: command.walletType,
            amount: command.amount,
            transactionDate,
            memo: command.memo,
            nextMonthCashYn:
              command.nextMonthCashYn === true &&
              isNextMonthCashEligible(command.walletType, command.transactionType),
            syncedAt: now,
            syncClientId: command.syncClientId ?? null,
            clientTempId: command.clientTempId ?? null
          },
          account.accountId,
          balanceDelta
        );
      } catch (err) {
        if (err instanceof BalanceViolationError) {
          throw new AppException("ACCOUNT_004", err.message, HttpStatus.BAD_REQUEST);
        }
        throw err;
      }

      return {
        transaction_id: Number(transaction.transactionId),
        updated_at: transaction.updatedAt.toISOString(),
        synced_at: transaction.syncedAt?.toISOString() ?? null
      };
    }

    const card = await this.transactionsRepository.findCard(command.walletId, command.userId);
    if (!card) {
      throw new AppException("TX_004", "존재하지 않는 카드입니다.", HttpStatus.NOT_FOUND);
    }

    if (command.installmentMonths) {
      const installmentInput: CreateInstallmentInput = {
        userId: command.userId,
        cardId: command.walletId,
        categoryId: command.categoryId,
        originalAmount: command.amount,
        installmentMonths: command.installmentMonths,
        purchaseDate: transactionDate,
        memo: command.memo,
        syncClientId: command.syncClientId ?? null,
        clientTempId: command.clientTempId ?? null
      };

      const { installment, transactions } =
        await this.transactionsRepository.createInstallmentWithTransactions(
          installmentInput,
          now
        );

      return {
        transaction_id: Number(transactions[0].transactionId),
        updated_at: transactions[0].updatedAt.toISOString(),
        synced_at: transactions[0].syncedAt?.toISOString() ?? null,
        installment_id: Number(installment.installmentId),
        transactions: transactions.map((t) => ({
          transaction_id: Number(t.transactionId),
          installment_seq: t.installmentSeq!,
          amount: t.amount.toNumber(),
          transaction_date: t.transactionDate.toISOString().split("T")[0]
        }))
      };
    }

    const transaction = await this.transactionsRepository.create({
      userId: command.userId,
      categoryId: command.categoryId,
      walletId: command.walletId,
      transactionType: command.transactionType,
      walletType: command.walletType,
      amount: command.amount,
      transactionDate,
      memo: command.memo,
      fixedExpenseYn:
        command.fixedExpenseYn === true &&
        isFixedExpenseEligible(command.walletType, command.transactionType, false),
      syncedAt: now,
      syncClientId: command.syncClientId ?? null,
      clientTempId: command.clientTempId ?? null
    });

    return {
      transaction_id: Number(transaction.transactionId),
      updated_at: transaction.updatedAt.toISOString(),
      synced_at: transaction.syncedAt?.toISOString() ?? null
    };
  }

  async convertToInstallment(
    transactionId: bigint,
    userId: bigint,
    installmentMonths: number
  ): Promise<CreateTransactionResult> {
    const existing = await this.transactionsRepository.findById(transactionId, userId);
    if (!existing) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }
    if (existing.walletType !== "CARD" || existing.transactionType !== "EXPENSE") {
      throw new AppException(
        "TX_008",
        "카드 지출 거래만 할부로 전환할 수 있습니다.",
        HttpStatus.BAD_REQUEST
      );
    }
    if (existing.installmentId) {
      throw new AppException(
        "TX_009",
        "이미 할부 거래입니다.",
        HttpStatus.BAD_REQUEST
      );
    }

    const card = await this.transactionsRepository.findOwnedCard(existing.walletId, userId);
    if (!card || card.deletedYn) {
      throw new AppException("TX_004", "존재하지 않는 카드입니다.", HttpStatus.NOT_FOUND);
    }

    const now = new Date();
    const installmentInput: CreateInstallmentInput = {
      userId,
      cardId: existing.walletId,
      categoryId: existing.categoryId,
      originalAmount: existing.amount.toNumber(),
      installmentMonths,
      purchaseDate: existing.transactionDate,
      memo: existing.memo ?? undefined
    };

    const { installment, transactions } =
      await this.transactionsRepository.createInstallmentWithTransactions(installmentInput, now);

    await this.transactionsRepository.softDeleteWithBalance(transactionId);

    return {
      transaction_id: Number(transactions[0].transactionId),
      updated_at: transactions[0].updatedAt.toISOString(),
      synced_at: transactions[0].syncedAt?.toISOString() ?? null,
      installment_id: Number(installment.installmentId),
      transactions: transactions.map((t) => ({
        transaction_id: Number(t.transactionId),
        installment_seq: t.installmentSeq!,
        amount: t.amount.toNumber(),
        transaction_date: t.transactionDate.toISOString().split("T")[0]
      }))
    };
  }

  private async assertAccountDailyBalanceAllowed(
    userId: bigint,
    accountId: bigint,
    options: {
      excludeTransactionId?: bigint;
      candidate?: BalanceCandidate;
    } = {}
  ): Promise<void> {
    const account = await this.transactionsRepository.findOwnedAccount(accountId, userId);
    if (!account) {
      throw new AppException("TX_003", "존재하지 않는 계좌입니다.", HttpStatus.NOT_FOUND);
    }

    const transactions = await this.transactionsRepository.findAccountTransactionsForBalance(
      accountId,
      userId
    );
    const filtered = transactions.filter(
      (transaction) => transaction.transactionId !== options.excludeTransactionId
    );
    const dailyDeltas = this.buildDailyDeltas(filtered, options.candidate);
    let balance = account.initialBalance.toNumber();
    const minimumAllowed = account.allowNegativeBalance
      ? -account.negativeBalanceLimit.toNumber()
      : 0;

    for (const delta of dailyDeltas.values()) {
      balance += delta;
      if (balance < minimumAllowed) {
        throw new AppException(
          "ACCOUNT_004",
          "잔액이 부족하거나 마이너스 한도를 초과했습니다.",
          HttpStatus.BAD_REQUEST
        );
      }
    }
  }

  private buildDailyDeltas(
    transactions: AccountBalanceTransaction[],
    candidate?: BalanceCandidate
  ): Map<string, number> {
    const dailyDeltas = new Map<string, number>();

    for (const transaction of transactions) {
      this.addDailyDelta(dailyDeltas, {
        transactionType: transaction.transactionType as "INCOME" | "EXPENSE",
        amount: transaction.amount.toNumber(),
        transactionDate: transaction.transactionDate
      });
    }

    if (candidate) {
      this.addDailyDelta(dailyDeltas, candidate);
    }

    return new Map(
      Array.from(dailyDeltas.entries()).sort(([left], [right]) => left.localeCompare(right))
    );
  }

  private addDailyDelta(dailyDeltas: Map<string, number>, entry: BalanceCandidate): void {
    const dateKey = entry.transactionDate.toISOString().split("T")[0];
    const delta = entry.transactionType === "INCOME" ? entry.amount : -entry.amount;
    dailyDeltas.set(dateKey, (dailyDeltas.get(dateKey) ?? 0) + delta);
  }
}
