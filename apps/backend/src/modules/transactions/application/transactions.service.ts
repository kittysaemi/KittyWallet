import { HttpStatus, Injectable } from "@nestjs/common";
import { Prisma, TransactionType, WalletType } from "@prisma/client";
import { AppException } from "../../../common/exceptions/app.exception";
import { getTodayInTimezone } from "../../../common/utils/date.util";
import { FixedExpenseOccurrenceService } from "../../fixed-expense/application/fixed-expense-occurrence.service";
import { resolveTimezoneSetting } from "../../settings/domain/settings-policy";
import {
  AllocationInput,
  assertAllocationSum,
  normalizeAllocations,
  normalizeSplitDisplayName,
  pickRepresentativeCategoryId
} from "../domain/allocation.policy";
import {
  hiddenCategoryNameError,
  NewCategoryPlan,
  normalizeTypedCategoryName,
  TYPED_CATEGORY_ICON_PROVIDER_KEY
} from "../domain/typed-category.policy";
import { BalanceViolationError, TransferGroupMismatchError } from "../domain/errors";
import { assertSplitEligible } from "../domain/split-eligibility.policy";
import {
  AccountBalanceTransaction,
  AllocationChange,
  AllocationRecord,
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
  /** 나눠 등록 여부(#461) */
  category_split_yn: boolean;
  split_display_name: string | null;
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
  /** 직접 입력 카테고리명(#461) 요청 원본. categoryId 대신 보내며 카드 지출에서만 허용한다. */
  categoryName?: unknown;
  transactionType?: string;
  amount?: number;
  memo?: string | null;
  transactionDate?: string;
  interest?: number;
  nextMonthCashYn?: boolean;
  fixedExpenseYn?: boolean;
  timezone?: string;
  /**
   * 나눠 등록 항목(#461) 요청 원본. 배열이면 항목 전체 교체, null이면 나눔 해제(categoryId 필요),
   * undefined이면 기존 항목을 유지한다. 형식 검증은 서비스가 TX_011로 처리한다.
   */
  allocations?: unknown[] | null;
  /** 나눈 결제 표시 이름(#461) 요청 원본. allocations 배열과 함께일 때만 반영하고, 그 외에는 무시한다. */
  splitDisplayName?: unknown;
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
  // true이면 거래일이 오늘 이후인 자동등록 예정 거래도 선택 기간 조건에 맞으면 포함한다(#462).
  includeScheduled?: boolean;
  transactionType?: string;
  page: number;
  limit: number;
  sort: string;
}

interface CreateTransactionCommand {
  userId: bigint;
  walletType: "ACCOUNT" | "CARD";
  walletId: bigint;
  /** allocations가 없으면 필수. allocations가 있으면 무시하고 대표 카테고리를 쓴다(#461). */
  categoryId?: bigint;
  /** 직접 입력 카테고리명(#461) 요청 원본. categoryId 대신 보내며 카드 지출에서만 허용한다. */
  categoryName?: unknown;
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
  /** 나눠 등록 항목(#461) 요청 원본. 온라인 요청에서만 전달되며 Sync Queue payload에는 없다. */
  allocations?: unknown[];
  /** 나눈 결제 표시 이름(#461) 요청 원본. allocations와 함께일 때만 저장한다. */
  splitDisplayName?: unknown;
}

interface ReclassifyInstallmentCommand {
  installmentId: bigint;
  userId: bigint;
  /** 배열이면 항목 전체 교체, null이면 나눔 해제 */
  allocations: unknown[] | null;
  /** 나눔 해제 시 적용할 단일 카테고리 */
  categoryId?: number;
  /** 직접 입력 카테고리명(#461) 요청 원본. categoryId 대신 보내며 카드 지출에서만 허용한다. */
  categoryName?: unknown;
  /** 나눈 할부 표시 이름(#461) 요청 원본. 배열 교체 때만 저장한다. */
  splitDisplayName?: unknown;
}

export interface ReclassifyInstallmentResult {
  installment_id: number;
  category_split_yn: boolean;
  split_display_name: string | null;
  allocations: TransactionAllocationItem[];
  updated_at: string;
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
  /**
   * 카드 결제 나눠 등록 여부(#461). 할부 회차 거래는 소속 할부의 나눔 여부를 반환한다.
   * 나눈 결제의 category_id·category_name은 대표 카테고리이다(기존 클라이언트 하위호환).
   */
  category_split_yn: boolean;
  /** 나눈 결제의 표시 이름(#461). 나누지 않은 결제와 표시 이름이 없는 기존 나눔 데이터는 null이다. 할부 회차는 소속 할부의 값이다. */
  split_display_name: string | null;
  /** 예정 거래 여부. 거래일이 오늘(사용자 timezone 기준) 이후인 할부가 아닌 거래이면 true(#462). */
  is_scheduled: boolean;
  /** 이 거래가 연결된 카드 고정지출 월별 기록 ID. 자동등록 항목 연결 거래가 아니면 null(#462). */
  fixed_expense_occurrence_id: number | null;
  /** 연결된 월별 기록의 원래 대상 월("YYYY-MM"). 상세 화면의 "N월분" 표시용(거래API 초안에 없는 추가 필드). */
  fixed_expense_target_month: string | null;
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

/** 나눠 등록 항목(#461). 독립 거래가 아니며 거래 상세에서만 노출한다. */
export interface TransactionAllocationItem {
  category_id: number;
  category_name: string;
  icon_id: number | null;
  amount: number;
  item_name: string | null;
  sort_order: number;
}

export interface TransactionDetailItem extends TransactionItem {
  installment_info?: InstallmentInfo | null;
  /** 나눠 등록 항목 목록(sort_order 오름차순). 나누지 않은 결제는 빈 배열이다. 할부 회차 거래는 소속 할부의 항목이다. */
  allocations: TransactionAllocationItem[];
}

export interface InstallmentTransactionItem {
  transaction_id: number;
  installment_seq: number;
  amount: number;
  transaction_date: string;
}

export interface CreateTransactionResult {
  transaction_id: number;
  /** 나눠 등록 여부(#461) */
  category_split_yn: boolean;
  split_display_name: string | null;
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
  constructor(
    private readonly transactionsRepository: TransactionsRepository,
    // 거래 삭제 시 자동등록 항목 월별 기록을 CANCELLED로 바꾸는 공개 Service(#462). 단위 테스트에서는 생략할 수 있다.
    private readonly fixedExpenseOccurrences?: FixedExpenseOccurrenceService
  ) {}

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
      command.categoryName !== undefined ||
      command.transactionType !== undefined ||
      command.amount !== undefined ||
      command.memo !== undefined ||
      command.transactionDate !== undefined ||
      command.interest !== undefined ||
      command.nextMonthCashYn !== undefined ||
      command.fixedExpenseYn !== undefined ||
      command.allocations !== undefined;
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

    // 나눠 등록 항목(#461)을 교체하는 요청이면 category_id는 무시하고 대표 카테고리를 쓴다.
    const replacesAllocations = Array.isArray(command.allocations);
    if (command.categoryId !== undefined && !replacesAllocations) {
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

    const split = await this.resolveSplitUpdate(command, existing, effWalletType, effTransactionType);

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
      ...(split.categoryId !== undefined
        ? { category: { connect: { categoryId: split.categoryId } } }
        : {}),
      ...(split.categorySplitYn !== undefined ? { categorySplitYn: split.categorySplitYn } : {}),
      ...(split.splitDisplayName !== undefined ? { splitDisplayName: split.splitDisplayName } : {}),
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
      updated = split.newCategories
        ? await this.transactionsRepository.updateWithBalances(
            command.transactionId,
            updateData,
            balanceChanges,
            split.allocationChange,
            split.newCategories
          )
        : split.allocationChange
          ? await this.transactionsRepository.updateWithBalances(
              command.transactionId,
              updateData,
              balanceChanges,
              split.allocationChange
            )
          : await this.transactionsRepository.updateWithBalances(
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
      category_split_yn: updated.categorySplitYn,
      split_display_name: updated.splitDisplayName,
      updated_at: updated.updatedAt.toISOString()
    };
  }

  /**
   * 거래 수정(#461)의 나눠 등록 규칙(거래API.md "나눠 등록 관련 수정 규칙")을 판단해 저장할 값을 정한다.
   * - allocations 배열: 분할 불가 대상 판별을 통과해야 하며 항목 전체 교체, 대표 카테고리로 category_id 갱신
   * - allocations null: 나눔 해제. 적용할 category_id 필수(없으면 VALIDATION_001)
   * - allocations 미전달 + 이미 나눈 일시불: 카드 지출 유지 필수(TX_012), 금액·카테고리 단독 변경 불가(TX_010·TX_012)
   */
  private async resolveSplitUpdate(
    command: UpdateTransactionCommand,
    existing: TransactionWithInstallment,
    effWalletType: "ACCOUNT" | "CARD",
    effTransactionType: "INCOME" | "EXPENSE"
  ): Promise<{
    categoryId?: bigint;
    categorySplitYn?: boolean;
    /** undefined는 기존 값 유지, null은 삭제(나눔 해제·이름 없음) */
    splitDisplayName?: string | null;
    allocationChange?: AllocationChange;
    newCategories?: NewCategoryPlan;
  }> {
    const isInstallmentRound = existing.installmentId !== null;

    // 직접 입력 카테고리(#461). allocations 배열이 있으면 항목의 값을 쓰므로 무시한다.
    let categoryId = command.categoryId !== undefined ? BigInt(command.categoryId) : undefined;
    let newCategories: NewCategoryPlan | undefined;
    if (command.categoryName !== undefined && !Array.isArray(command.allocations)) {
      const typed = await this.resolveSingleTypedCategory(
        command.userId,
        command.categoryName,
        command.categoryId,
        effWalletType,
        effTransactionType,
        isInstallmentRound
      );
      categoryId = typed.categoryId;
      newCategories = typed.newCategories;
    }

    if (command.allocations === null) {
      if (isInstallmentRound) {
        // 할부는 할부 재분류 API로만 나눈다(회차 개별 지정 불가).
        this.assertSplitTarget(existing, effWalletType, effTransactionType, false, true);
      }
      if (categoryId === undefined) {
        throw new AppException(
          "VALIDATION_001",
          "나눔을 해제하려면 적용할 카테고리가 필요합니다.",
          HttpStatus.BAD_REQUEST
        );
      }
      return {
        categoryId,
        ...(newCategories ? { newCategories } : {}),
        ...(existing.categorySplitYn
          ? {
              categorySplitYn: false,
              splitDisplayName: null,
              allocationChange: { userId: command.userId, items: null }
            }
          : {})
      };
    }

    if (command.allocations !== undefined) {
      const linked = await this.transactionsRepository.isLinkedToFixedExpenseAutoItem(
        existing.transactionId
      );
      this.assertSplitTarget(existing, effWalletType, effTransactionType, linked, isInstallmentRound);

      const effAmount = command.amount ?? existing.amount.toNumber();
      const existingCategoryIds = existing.categorySplitYn
        ? new Set(
            (
              await this.transactionsRepository.findTransactionAllocations(
                existing.transactionId,
                command.userId
              )
            ).map((record) => record.categoryId.toString())
          )
        : new Set<string>();
      const prepared = await this.prepareAllocations(
        command.allocations,
        command.userId,
        effAmount,
        existingCategoryIds
      );
      // 항목 전체 교체와 함께 표시 이름도 교체한다(미전달이면 표시 이름 없음).
      const splitDisplayName = normalizeSplitDisplayName(command.splitDisplayName);
      return {
        categoryId: prepared.representativeCategoryId,
        categorySplitYn: true,
        splitDisplayName,
        allocationChange: { userId: command.userId, items: prepared.items },
        ...(prepared.newCategories ? { newCategories: prepared.newCategories } : {})
      };
    }

    if (existing.categorySplitYn) {
      // 나눈 일시불은 카드 지출로 유지해야 한다. 계좌·수입으로 바꾸려면 allocations:null을 함께 보낸다.
      this.assertSplitTarget(existing, effWalletType, effTransactionType, false, false);
      if (command.amount !== undefined && command.amount !== existing.amount.toNumber()) {
        throw new AppException(
          "TX_010",
          "나눈 결제의 금액을 바꾸려면 나눈 항목도 함께 보내야 합니다.",
          HttpStatus.BAD_REQUEST
        );
      }
      if (categoryId !== undefined && categoryId !== existing.categoryId) {
        throw new AppException(
          "TX_012",
          "나눈 결제의 카테고리는 나눔을 해제하거나 항목을 교체해서 바꿔야 합니다.",
          HttpStatus.BAD_REQUEST
        );
      }
    }

    return {
      ...(categoryId !== undefined ? { categoryId } : {}),
      ...(newCategories ? { newCategories } : {})
    };
  }

  // 분할 불가 대상 판별(split-eligibility.policy)을 한 곳에서 호출한다. 판별 조건을 이 서비스에 복사하지 않는다.
  private assertSplitTarget(
    existing: TransactionWithInstallment,
    walletType: "ACCOUNT" | "CARD",
    transactionType: "INCOME" | "EXPENSE",
    linkedToFixedExpenseAutoItem: boolean,
    isInstallmentRound: boolean
  ): void {
    assertSplitEligible({
      walletType,
      transactionType,
      transferGroupId: existing.transferGroupId,
      isInstallmentRound,
      autoRegisteredYn: existing.autoRegisteredYn,
      linkedToFixedExpenseAutoItem
    });
  }

  /**
   * 나눠 등록 항목 요청(#461)을 검증한다. 항목 값(TX_011) → 카테고리 존재(CATEGORY_002)·표시 여부(TX_011) →
   * 합계(TX_010) 순서이다. existingCategoryIds는 이미 저장된 항목이 쓰는 카테고리이며, 숨김 처리되었어도
   * 계속 쓸 수 있다(새로 선택하는 것만 막는다).
   */
  private async prepareAllocations(
    raw: unknown,
    userId: bigint,
    total: number,
    existingCategoryIds: Set<string> = new Set()
  ): Promise<{
    items: AllocationInput[];
    representativeCategoryId: bigint;
    newCategories?: NewCategoryPlan;
  }> {
    const normalized = normalizeAllocations(raw);
    const categoryIds = Array.from(
      new Set(
        normalized
          .filter((item) => item.categoryName === undefined)
          .map((item) => item.categoryId.toString())
      )
    ).map((id) => BigInt(id));
    const categories =
      categoryIds.length > 0
        ? await this.transactionsRepository.findAllocationCategories(categoryIds, userId)
        : [];
    const categoryMap = new Map(categories.map((c) => [c.categoryId.toString(), c]));
    for (const categoryId of categoryIds) {
      const category = categoryMap.get(categoryId.toString());
      if (!category) {
        throw new AppException("CATEGORY_002", "카테고리를 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
      }
      if (!category.show && !existingCategoryIds.has(categoryId.toString())) {
        throw new AppException(
          "TX_011",
          "숨김 처리된 카테고리는 새로 선택할 수 없습니다.",
          HttpStatus.BAD_REQUEST
        );
      }
    }
    assertAllocationSum(normalized, total);

    const typedNames = normalized.flatMap((item) =>
      item.categoryName === undefined ? [] : [item.categoryName]
    );
    if (typedNames.length === 0) {
      return {
        items: normalized,
        representativeCategoryId: pickRepresentativeCategoryId(normalized)
      };
    }
    const typed = await this.resolveTypedCategories(userId, typedNames);
    const items = normalized.map(({ categoryName, ...item }) =>
      categoryName === undefined
        ? item
        : { ...item, categoryId: typed.idByName.get(categoryName) as bigint }
    );
    return {
      items,
      representativeCategoryId: pickRepresentativeCategoryId(items),
      ...(typed.newCategories ? { newCategories: typed.newCategories } : {})
    };
  }

  /**
   * 직접 입력 카테고리명(#461)을 해석한다. 같은 이름의 표시 중 카테고리는 재사용하고, 숨김 이름이면
   * CATEGORY_004, 없으면 저장 트랜잭션에서 만들 목록에 넣는다(같은 이름은 1개). 여기서는 쓰지 않는다.
   */
  private async resolveTypedCategories(
    userId: bigint,
    names: string[]
  ): Promise<{ idByName: Map<string, bigint>; newCategories?: NewCategoryPlan }> {
    const unique = Array.from(new Set(names));
    const matches = await this.transactionsRepository.findCategoriesByNames(unique, userId);
    const idByName = new Map<string, bigint>();
    const entries: NewCategoryPlan["entries"] = [];
    for (const name of unique) {
      const sameName = matches.filter((category) => category.categoryName === name);
      const visible = sameName.find((category) => category.show);
      if (visible) {
        idByName.set(name, visible.categoryId);
        continue;
      }
      if (sameName.length > 0) {
        throw hiddenCategoryNameError(name);
      }
      const tempId = BigInt(-(entries.length + 1));
      entries.push({ tempId, name });
      idByName.set(name, tempId);
    }
    if (entries.length === 0) return { idByName };

    const iconId = await this.transactionsRepository.findDefaultIconId(
      TYPED_CATEGORY_ICON_PROVIDER_KEY
    );
    if (iconId === null) {
      throw new AppException("ICON_002", "아이콘을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }
    return { idByName, newCategories: { userId, iconId, entries } };
  }

  /** 항목 1개(단일 카테고리) 결제의 직접 입력 카테고리명(#461). 카드 지출에서만 허용한다. */
  private async resolveSingleTypedCategory(
    userId: bigint,
    rawName: unknown,
    categoryId: unknown,
    walletType: "ACCOUNT" | "CARD",
    transactionType: "INCOME" | "EXPENSE",
    isInstallmentRound: boolean
  ): Promise<{ categoryId: bigint; newCategories?: NewCategoryPlan }> {
    if (categoryId !== undefined) {
      throw new AppException(
        "VALIDATION_001",
        "카테고리는 선택과 직접 입력 중 하나만 보내야 합니다.",
        HttpStatus.BAD_REQUEST
      );
    }
    if (walletType !== "CARD" || transactionType !== "EXPENSE" || isInstallmentRound) {
      throw new AppException(
        "TX_012",
        "카테고리 직접 입력은 카드 지출에서만 할 수 있습니다.",
        HttpStatus.BAD_REQUEST
      );
    }
    const name = normalizeTypedCategoryName(rawName, "VALIDATION_001");
    const typed = await this.resolveTypedCategories(userId, [name]);
    return {
      categoryId: typed.idByName.get(name) as bigint,
      ...(typed.newCategories ? { newCategories: typed.newCategories } : {})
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

    // 자동등록 항목에 연결된 거래를 삭제하면 해당 월 기록을 CANCELLED로 처리한다(자동으로 새로 등록하지 않는다, #462).
    await this.fixedExpenseOccurrences?.cancelByDeletedTransaction(userId, transactionId);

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
    const todayStr = getTodayInTimezone(timezone);
    const visibleUntil = new Date(`${todayStr}T00:00:00.000Z`);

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
      // include_scheduled=true이면 예정 거래도 목록·건수·페이지에 포함한다. 카드 기간 사용액은 아래에서 항상 visibleUntil을 쓴다(#462).
      visibleUntil: command.includeScheduled ? undefined : visibleUntil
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

    const items = await this.attachWalletNames(transactions, todayStr);
    const period_summary = isCardFilter ? { total_expense: cardExpense as number } : null;

    return { items, page: command.page, limit: command.limit, total_count: total, period_summary };
  }

  async getTransaction(transactionId: bigint, userId: bigint): Promise<TransactionDetailItem> {
    const transaction = await this.transactionsRepository.findById(transactionId, userId);
    if (!transaction) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }

    const [item] = await this.attachWalletNames([transaction], undefined, userId);
    const detail: TransactionDetailItem = {
      ...item,
      allocations: await this.getAllocations(transaction, userId, item.category_split_yn)
    };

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

  // 나눠 등록 항목(#461)을 상세 응답 형식으로 만든다. 나누지 않은 결제는 항목 조회 없이 빈 배열을 반환한다.
  private async getAllocations(
    transaction: TransactionWithInstallment,
    userId: bigint,
    categorySplit: boolean
  ): Promise<TransactionAllocationItem[]> {
    if (!categorySplit) {
      return [];
    }
    const records = transaction.installmentId
      ? await this.transactionsRepository.findInstallmentAllocations(
          transaction.installmentId,
          userId
        )
      : await this.transactionsRepository.findTransactionAllocations(
          transaction.transactionId,
          userId
        );
    return this.toAllocationItems(records);
  }

  private toAllocationItems(records: AllocationRecord[]): TransactionAllocationItem[] {
    return records.map((record) => ({
      category_id: Number(record.categoryId),
      category_name: record.categoryName,
      icon_id: Number(record.iconId),
      amount: record.amount.toNumber(),
      item_name: record.itemName,
      sort_order: record.sortOrder
    }));
  }

  /**
   * 할부 재분류(#461). 진행 중·완료 할부의 전체 결제(최초 원금)를 카테고리별 항목으로 나누거나 교체·해제한다.
   * 회차 거래의 날짜·금액·이자와 최초 원금·개월 수는 바꾸지 않는다. 같은 요청을 반복해도 결과가 같다(멱등).
   */
  async reclassifyInstallment(
    command: ReclassifyInstallmentCommand
  ): Promise<ReclassifyInstallmentResult> {
    const installment = await this.transactionsRepository.findInstallmentById(
      command.installmentId
    );
    if (!installment) {
      throw new AppException("TX_005", "할부 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }
    if (installment.userId !== command.userId) {
      throw new AppException("AUTH_009", "접근 권한이 없습니다.", HttpStatus.FORBIDDEN);
    }

    if (command.allocations === null) {
      let released: Awaited<ReturnType<TransactionsRepository["replaceInstallmentAllocations"]>>;
      if (command.categoryName !== undefined) {
        const typed = await this.resolveSingleTypedCategory(
          command.userId,
          command.categoryName,
          command.categoryId,
          "CARD",
          "EXPENSE",
          false
        );
        released = await this.transactionsRepository.replaceInstallmentAllocations(
          command.installmentId,
          command.userId,
          typed.categoryId,
          null,
          null,
          typed.newCategories
        );
      } else {
        if (command.categoryId === undefined) {
          throw new AppException(
            "VALIDATION_001",
            "나눔을 해제하려면 적용할 카테고리가 필요합니다.",
            HttpStatus.BAD_REQUEST
          );
        }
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
        released = await this.transactionsRepository.replaceInstallmentAllocations(
          command.installmentId,
          command.userId,
          BigInt(command.categoryId),
          null
        );
      }
      return {
        installment_id: Number(released.installmentId),
        category_split_yn: false,
        split_display_name: null,
        allocations: [],
        updated_at: released.updatedAt.toISOString()
      };
    }

    // 할부 재분류는 카드 지출의 전체 결제를 대상으로 한다. 회차 개별 지정이 아니므로 isInstallmentRound=false이다.
    assertSplitEligible({
      walletType: "CARD",
      transactionType: "EXPENSE",
      transferGroupId: null,
      isInstallmentRound: false,
      autoRegisteredYn: false,
      linkedToFixedExpenseAutoItem: false
    });
    const existingCategoryIds = new Set(
      (
        await this.transactionsRepository.findInstallmentAllocations(
          command.installmentId,
          command.userId
        )
      ).map((record) => record.categoryId.toString())
    );
    const prepared = await this.prepareAllocations(
      command.allocations,
      command.userId,
      installment.originalAmount.toNumber(),
      existingCategoryIds
    );
    // 표시 이름 검증(60자)은 항목 교체 전에 처리해 값 오류 때 아무것도 저장하지 않는다.
    const splitDisplayName = normalizeSplitDisplayName(command.splitDisplayName);
    const updated = await this.transactionsRepository.replaceInstallmentAllocations(
      command.installmentId,
      command.userId,
      prepared.representativeCategoryId,
      prepared.items,
      splitDisplayName,
      ...(prepared.newCategories ? [prepared.newCategories] : [])
    );
    const records = await this.transactionsRepository.findInstallmentAllocations(
      command.installmentId,
      command.userId
    );
    return {
      installment_id: Number(updated.installmentId),
      category_split_yn: true,
      split_display_name: updated.splitDisplayName,
      allocations: this.toAllocationItems(records),
      updated_at: updated.updatedAt.toISOString()
    };
  }

  async getRecentTransactions(
    userId: bigint,
    limit: number
  ): Promise<{ items: TransactionItem[] }> {
    const transactions = await this.transactionsRepository.findRecent(userId, limit);
    const items = await this.attachWalletNames(transactions, undefined, userId);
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
    transactions: TransactionWithInstallment[],
    knownToday?: string,
    userId?: bigint
  ): Promise<TransactionItem[]> {
    const today = await this.resolveTodayForScheduled(transactions, knownToday, userId);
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

    return transactions.map((t) => this.toItem(t, accountMap, cardMap, today));
  }

  /**
   * is_scheduled 판단에 쓰는 사용자 timezone 기준 오늘. 거래일이 모두 충분히 과거이면(어느 timezone에서도 오늘 이후가 될 수 없으면)
   * 설정 조회 없이 null을 돌려준다.
   */
  private async resolveTodayForScheduled(
    transactions: TransactionWithInstallment[],
    knownToday?: string,
    userId?: bigint
  ): Promise<string | null> {
    if (knownToday) {
      return knownToday;
    }
    if (userId === undefined) {
      return null;
    }
    const earliestToday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString().split("T")[0];
    const mayBeScheduled = transactions.some(
      (t) => !t.installmentId && t.transactionDate.toISOString().split("T")[0] > earliestToday
    );
    if (!mayBeScheduled) {
      return null;
    }
    const timezone = resolveTimezoneSetting(
      await this.transactionsRepository.getUserTimezoneSetting(userId)
    );
    return getTodayInTimezone(timezone);
  }

  private toItem(
    t: TransactionWithInstallment,
    accountMap: Map<string, { name: string; deleted: boolean }>,
    cardMap: Map<string, { name: string; deleted: boolean }>,
    today: string | null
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
      // 할부 회차 거래는 소속 할부의 나눔 여부를 따른다(#461). 회차 거래 자체의 플래그는 항상 false이다.
      category_split_yn: t.installmentId
        ? (t.cardInstallment?.categorySplitYn ?? false)
        : t.categorySplitYn,
      split_display_name: t.installmentId
        ? (t.cardInstallment?.splitDisplayName ?? null)
        : t.splitDisplayName,
      is_scheduled:
        today !== null &&
        !t.installmentId &&
        t.transactionDate.toISOString().split("T")[0] > today,
      fixed_expense_occurrence_id: t.fixedExpenseOccurrence
        ? Number(t.fixedExpenseOccurrence.occurrenceId)
        : null,
      fixed_expense_target_month: t.fixedExpenseOccurrence?.targetMonth
        ? t.fixedExpenseOccurrence.targetMonth.toISOString().slice(0, 7)
        : null,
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

    // 나눠 등록(#461): 분할 불가 대상 판별과 항목 검증을 거치고, 상위 category_id는 대표 카테고리로 저장한다.
    let categoryId = command.categoryId;
    let allocationItems: AllocationInput[] | undefined;
    // 표시 이름은 allocations와 함께일 때만 저장한다(없이 보내면 무시). 값 검증(60자)은 쓰기 전에 TX_011로 처리한다.
    let splitDisplayName: string | null = null;
    let newCategories: NewCategoryPlan | undefined;
    if (command.allocations !== undefined) {
      assertSplitEligible({
        walletType: command.walletType,
        transactionType: command.transactionType,
        transferGroupId: null,
        isInstallmentRound: false,
        autoRegisteredYn: false,
        linkedToFixedExpenseAutoItem: false
      });
      const prepared = await this.prepareAllocations(
        command.allocations,
        command.userId,
        command.amount
      );
      allocationItems = prepared.items;
      categoryId = prepared.representativeCategoryId;
      newCategories = prepared.newCategories;
      splitDisplayName = normalizeSplitDisplayName(command.splitDisplayName);
    } else if (command.categoryName !== undefined) {
      const typed = await this.resolveSingleTypedCategory(
        command.userId,
        command.categoryName,
        categoryId,
        command.walletType,
        command.transactionType,
        false
      );
      categoryId = typed.categoryId;
      newCategories = typed.newCategories;
    } else {
      if (categoryId === undefined) {
        throw new AppException(
          "VALIDATION_001",
          "카테고리를 선택해주세요.",
          HttpStatus.BAD_REQUEST
        );
      }
      const category = await this.transactionsRepository.findCategory(categoryId, command.userId);
      if (!category) {
        throw new AppException(
          "CATEGORY_002",
          "카테고리를 찾을 수 없습니다.",
          HttpStatus.NOT_FOUND
        );
      }
    }
    const resolvedCategoryId = categoryId as bigint;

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
            categoryId: resolvedCategoryId,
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
        category_split_yn: false,
        split_display_name: null,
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
        categoryId: resolvedCategoryId,
        originalAmount: command.amount,
        installmentMonths: command.installmentMonths,
        purchaseDate: transactionDate,
        memo: command.memo,
        syncClientId: command.syncClientId ?? null,
        clientTempId: command.clientTempId ?? null,
        ...(allocationItems ? { allocations: allocationItems, splitDisplayName } : {}),
        ...(newCategories ? { newCategories } : {})
      };

      const { installment, transactions } =
        await this.transactionsRepository.createInstallmentWithTransactions(
          installmentInput,
          now
        );

      return {
        transaction_id: Number(transactions[0].transactionId),
        category_split_yn: installment.categorySplitYn,
        split_display_name: installment.splitDisplayName,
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
      categoryId: resolvedCategoryId,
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
      clientTempId: command.clientTempId ?? null,
      ...(allocationItems ? { allocations: allocationItems, splitDisplayName } : {}),
      ...(newCategories ? { newCategories } : {})
    });

    return {
      transaction_id: Number(transaction.transactionId),
      category_split_yn: transaction.categorySplitYn,
      split_display_name: transaction.splitDisplayName,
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

    // 나눠 등록한 일시불(#461)은 항목을 할부 항목으로 복사해 배분을 보존한다. 항목 합계는 원거래 금액과 같다.
    const existingAllocations = existing.categorySplitYn
      ? await this.transactionsRepository.findTransactionAllocations(transactionId, userId)
      : [];

    const now = new Date();
    const installmentInput: CreateInstallmentInput = {
      userId,
      cardId: existing.walletId,
      categoryId: existing.categoryId,
      originalAmount: existing.amount.toNumber(),
      installmentMonths,
      purchaseDate: existing.transactionDate,
      memo: existing.memo ?? undefined,
      ...(existingAllocations.length > 0
        ? {
            allocations: existingAllocations.map((record) => ({
              categoryId: record.categoryId,
              amount: record.amount.toNumber(),
              itemName: record.itemName
            })),
            // 표시 이름도 함께 옮긴다.
            splitDisplayName: existing.splitDisplayName
          }
        : {}),
      // 원거래 삭제와 할부 생성·항목 복사를 한 트랜잭션으로 처리한다(원자성).
      replaceTransactionId: transactionId
    };

    const { installment, transactions } =
      await this.transactionsRepository.createInstallmentWithTransactions(installmentInput, now);

    return {
      transaction_id: Number(transactions[0].transactionId),
      category_split_yn: installment.categorySplitYn,
      split_display_name: installment.splitDisplayName,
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
