import { Injectable } from "@nestjs/common";
import {
  Account,
  Card,
  CardInstallment,
  Category,
  Prisma,
  Transaction,
  TransactionType,
  WalletType
} from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";
import { AllocationInput } from "../domain/allocation.policy";
import { BalanceViolationError } from "../domain/errors";
import { NewCategoryPlan } from "../domain/typed-category.policy";

export type TransactionWithCategory = Transaction & { category: Category };
export type TransactionWithInstallment = Transaction & {
  category: Category;
  cardInstallment: CardInstallment | null;
  /** 자동등록 항목 월별 기록 연결(#462). 조회 시에만 채운다. */
  fixedExpenseOccurrence?: { occurrenceId: bigint; targetMonth?: Date } | null;
};

// 목록·상세 조회가 함께 읽는 관계. fixed_expense_occurrence_id·fixed_expense_target_month(#462)를 위해 월별 기록의 ID와 대상 월을 읽는다.
const LIST_INCLUDE = {
  category: true,
  cardInstallment: true,
  fixedExpenseOccurrence: { select: { occurrenceId: true, targetMonth: true } }
} satisfies Prisma.TransactionInclude;

// 다중 선택 지갑 필터(#353): 지갑은 (지갑유형, 지갑ID) 쌍으로만 식별되므로 ID 목록이 아니라
// 쌍의 목록으로 받는다(계좌 1번과 카드 1번은 서로 다른 지갑이다).
export interface WalletRef {
  walletType: WalletType;
  walletId: bigint;
}

export interface FindTransactionsCondition {
  userId: bigint;
  startDate?: Date;
  endDate?: Date;
  keyword?: string;
  // 키워드와 이름이 일치하는 계좌/카드(#353). 지갑은 거래 테이블에 관계가 없는 walletType+walletId
  // 구조라 서비스에서 먼저 이름으로 찾아 넘겨준다.
  keywordWalletRefs?: WalletRef[];
  walletType?: WalletType;
  walletId?: bigint;
  categoryId?: bigint;
  // 다중 선택 필터(#353). 지정되면 단일 값(categoryId/walletType+walletId)보다 우선한다.
  categoryIds?: bigint[];
  walletRefs?: WalletRef[];
  // 할부 거래(installmentId가 있는 거래)를 목록에서 제외한다.
  excludeInstallment?: boolean;
  transactionType?: TransactionType;
  // 이 날짜(사용자 설정 timezone 기준 오늘, UTC 자정) 이후의 할부가 아닌 거래를 제외한다(#443).
  // 자동등록 예정 거래를 목록에 포함하는 호출(include_scheduled=true, #462)은 지정하지 않는다.
  visibleUntil?: Date;
}

export interface CreateTransactionInput {
  userId: bigint;
  categoryId: bigint;
  walletId: bigint;
  transactionType: TransactionType;
  walletType: WalletType;
  amount: number;
  transactionDate: Date;
  memo?: string | null;
  syncedAt?: Date | null;
  syncClientId?: bigint | null;
  clientTempId?: string | null;
  installmentId?: bigint | null;
  installmentSeq?: number | null;
  installmentTotalCount?: number | null;
  nextMonthCashYn?: boolean;
  fixedExpenseYn?: boolean;
  /** 나눠 등록 항목(#461). 있으면 결제와 항목을 한 번의 트랜잭션으로 저장하고 category_split_yn=true로 둔다. */
  allocations?: AllocationInput[];
  /** 나눈 결제 표시 이름(#461). allocations와 함께만 저장한다. */
  splitDisplayName?: string | null;
  /** 직접 입력 카테고리(#461). 결제와 같은 트랜잭션에서 만들고 임시 ID를 바꿔 저장한다. */
  newCategories?: NewCategoryPlan;
}

export interface CreateInstallmentInput {
  userId: bigint;
  cardId: bigint;
  categoryId: bigint;
  originalAmount: number;
  installmentMonths: number;
  purchaseDate: Date;
  memo?: string | null;
  syncClientId?: bigint | null;
  clientTempId?: string | null;
  /** 나눠 등록 항목(#461). 최초 원금 기준이며 회차 거래에는 항목을 만들지 않는다. */
  allocations?: AllocationInput[];
  /** 나눈 할부 표시 이름(#461). allocations와 함께만 저장한다. */
  splitDisplayName?: string | null;
  /** 직접 입력 카테고리(#461). 할부와 같은 트랜잭션에서 만든다. */
  newCategories?: NewCategoryPlan;
  /** 일시불→할부 전환(#461)에서 할부 생성과 같은 트랜잭션으로 소프트 삭제할 원거래 ID. */
  replaceTransactionId?: bigint;
}

/** 거래 수정(#461)의 나눠 등록 항목 변경. items가 null이면 항목을 모두 삭제(나눔 해제)한다. */
export interface AllocationChange {
  userId: bigint;
  items: AllocationInput[] | null;
}

/** 나눠 등록 항목 선택 가능 여부 확인용 카테고리 정보(사용자 기준 표시 여부 반영). */
export interface AllocationCategoryInfo {
  categoryId: bigint;
  show: boolean;
}

/** 나눠 등록 항목(#461) 조회 결과. 일시불(TRANSACTION_ITEM)과 할부(CARD_INSTALLMENT_ITEM)가 같은 형태를 쓴다. */
export interface AllocationRecord {
  categoryId: bigint;
  categoryName: string;
  iconId: bigint;
  amount: Prisma.Decimal;
  itemName: string | null;
  sortOrder: number;
}

export type AccountBalanceTransaction = Pick<
  Transaction,
  "transactionId" | "transactionType" | "amount" | "transactionDate"
>;

// 오늘 이후 날짜의 할부가 아닌 거래(카드 고정지출 자동 등록 거래)는 해당 날짜가 될 때까지
// 조회·집계에서 제외한다. 할부 회차는 거래일과 무관하게 그대로 조회한다(#443).
function visibleUntilFilter(visibleUntil?: Date): Prisma.TransactionWhereInput | undefined {
  return visibleUntil
    ? { OR: [{ transactionDate: { lte: visibleUntil } }, { installmentId: { not: null } }] }
    : undefined;
}

/**
 * 직접 입력 카테고리(#461)를 저장 트랜잭션 안에서 만들고, 임시 ID를 실제 ID로 바꾸는 함수를 돌려준다.
 * 같은 이름이 이미 생겼으면(재시도 등) 새로 만들지 않고 그 카테고리를 쓴다.
 */
async function createPlannedCategories(
  tx: Prisma.TransactionClient,
  plan: NewCategoryPlan | undefined
): Promise<(categoryId: bigint) => bigint> {
  const created = new Map<bigint, bigint>();
  for (const entry of plan?.entries ?? []) {
    const existing = await tx.category.findFirst({
      where: { userId: plan!.userId, categoryName: entry.name }
    });
    const category =
      existing ??
      (await tx.category.create({
        data: {
          user: { connect: { userId: plan!.userId } },
          icon: { connect: { iconId: plan!.iconId } },
          categoryName: entry.name,
          show: true,
          isDefault: false
        }
      }));
    created.set(entry.tempId, category.categoryId);
  }
  return (categoryId) => created.get(categoryId) ?? categoryId;
}

@Injectable()
export class TransactionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getUserTimezoneSetting(userId: bigint): Promise<unknown> {
    const setting = await this.prisma.userSetting.findUnique({
      where: { userId_settingKey: { userId, settingKey: "timezone" } },
      select: { settingValue: true }
    });
    return setting?.settingValue ?? null;
  }

  private buildWhere(condition: FindTransactionsCondition): Prisma.TransactionWhereInput {
    const dateFilter: Prisma.DateTimeFilter | undefined =
      condition.startDate || condition.endDate
        ? {
            ...(condition.startDate ? { gte: condition.startDate } : {}),
            ...(condition.endDate ? { lte: condition.endDate } : {})
          }
        : undefined;

    // 다중 선택이 지정되면 그것을 쓰고, 아니면 기존 단일 값 필터를 그대로 사용한다
    // (검색/지갑별 거래내역 등 단일 값만 보내는 호출부와의 호환 유지).
    const categoryFilter = condition.categoryIds?.length
      ? { categoryId: { in: condition.categoryIds } }
      : condition.categoryId
        ? { categoryId: condition.categoryId }
        : {};

    const walletFilter = condition.walletRefs?.length
      ? {
          OR: condition.walletRefs.map((ref) => ({
            walletType: ref.walletType,
            walletId: ref.walletId
          }))
        }
      : {
          ...(condition.walletType ? { walletType: condition.walletType } : {}),
          ...(condition.walletId ? { walletId: condition.walletId } : {})
        };

    // 키워드는 메모·카테고리명·계좌명·카드명 중 하나라도 부분 일치하면 조회한다(#353).
    // walletFilter도 OR를 쓸 수 있어 같은 레벨에 펼치지 않고 AND로 묶는다.
    const keywordFilter: Prisma.TransactionWhereInput | undefined = condition.keyword
      ? {
          OR: [
            { memo: { contains: condition.keyword, mode: "insensitive" } },
            { category: { categoryName: { contains: condition.keyword, mode: "insensitive" } } },
            ...(condition.keywordWalletRefs ?? []).map((ref) => ({
              walletType: ref.walletType,
              walletId: ref.walletId
            }))
          ]
        }
      : undefined;

    const andFilters = [keywordFilter, visibleUntilFilter(condition.visibleUntil)].filter(
      (filter): filter is Prisma.TransactionWhereInput => filter !== undefined
    );

    return {
      userId: condition.userId,
      deletedYn: false,
      ...(dateFilter ? { transactionDate: dateFilter } : {}),
      ...(andFilters.length > 0 ? { AND: andFilters } : {}),
      ...walletFilter,
      ...categoryFilter,
      ...(condition.excludeInstallment ? { installmentId: null } : {}),
      ...(condition.transactionType ? { transactionType: condition.transactionType } : {})
    };
  }

  findMany(
    condition: FindTransactionsCondition,
    page: number,
    limit: number,
    orderBy: Prisma.TransactionOrderByWithRelationInput[]
  ): Promise<TransactionWithInstallment[]> {
    return this.prisma.transaction.findMany({
      where: this.buildWhere(condition),
      include: LIST_INCLUDE,
      orderBy,
      skip: (page - 1) * limit,
      take: limit
    });
  }

  count(condition: FindTransactionsCondition): Promise<number> {
    return this.prisma.transaction.count({ where: this.buildWhere(condition) });
  }

  findById(transactionId: bigint, userId: bigint): Promise<TransactionWithInstallment | null> {
    return this.prisma.transaction.findFirst({
      where: { transactionId, userId, deletedYn: false },
      include: LIST_INCLUDE
    });
  }

  findRecent(userId: bigint, limit: number): Promise<TransactionWithInstallment[]> {
    return this.prisma.transaction.findMany({
      // 자동등록 거래(auto_registered_yn=true)는 날짜와 무관하게 제외한다. limit 적용 전에 조회 조건으로 거른다(#462).
      where: { userId, deletedYn: false, autoRegisteredYn: false },
      include: LIST_INCLUDE,
      orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
      take: limit
    });
  }

  findInstallmentTransactions(installmentId: bigint, userId: bigint): Promise<Transaction[]> {
    return this.prisma.transaction.findMany({
      where: { installmentId, userId, deletedYn: false },
      orderBy: [{ installmentSeq: "asc" }]
    });
  }

  // 나눠 등록 항목(#461)은 조회 시 숨김 처리(show=false)된 카테고리도 그대로 표시하므로 카테고리 조건을 두지 않는다.
  // 상위 결제가 삭제(deleted_yn)된 경우는 호출하는 쪽이 상위를 먼저 조회하면서 걸러낸다.
  async findTransactionAllocations(
    transactionId: bigint,
    userId: bigint
  ): Promise<AllocationRecord[]> {
    const rows = await this.prisma.transactionItem.findMany({
      where: { transactionId, userId },
      include: { category: { select: { categoryName: true, iconId: true } } },
      orderBy: { sortOrder: "asc" }
    });
    return rows.map((row) => ({
      categoryId: row.categoryId,
      categoryName: row.category.categoryName,
      iconId: row.category.iconId,
      amount: row.amount,
      itemName: row.itemName,
      sortOrder: row.sortOrder
    }));
  }

  async findInstallmentAllocations(
    installmentId: bigint,
    userId: bigint
  ): Promise<AllocationRecord[]> {
    const rows = await this.prisma.cardInstallmentItem.findMany({
      where: { installmentId, userId },
      include: { category: { select: { categoryName: true, iconId: true } } },
      orderBy: { sortOrder: "asc" }
    });
    return rows.map((row) => ({
      categoryId: row.categoryId,
      categoryName: row.category.categoryName,
      iconId: row.category.iconId,
      amount: row.amount,
      itemName: row.itemName,
      sortOrder: row.sortOrder
    }));
  }

  createInstallmentWithTransactions(
    installmentInput: CreateInstallmentInput,
    now: Date
  ): Promise<{ installment: CardInstallment; transactions: Transaction[] }> {
    return this.prisma.$transaction(async (tx) => {
      const resolveId = await createPlannedCategories(tx, installmentInput.newCategories);
      const categoryId = resolveId(installmentInput.categoryId);
      const installment = await tx.cardInstallment.create({
        data: {
          user: { connect: { userId: installmentInput.userId } },
          card: { connect: { cardId: installmentInput.cardId } },
          category: { connect: { categoryId } },
          originalAmount: installmentInput.originalAmount,
          installmentMonths: installmentInput.installmentMonths,
          purchaseDate: installmentInput.purchaseDate,
          memo: installmentInput.memo ?? null,
          deletedYn: false,
          ...(installmentInput.allocations
            ? {
                categorySplitYn: true,
                splitDisplayName: installmentInput.splitDisplayName ?? null,
                installmentItems: {
                  createMany: {
                    data: installmentInput.allocations.map((item, index) => ({
                      userId: installmentInput.userId,
                      categoryId: resolveId(item.categoryId),
                      amount: item.amount,
                      itemName: item.itemName,
                      sortOrder: index + 1
                    }))
                  }
                }
              }
            : {})
        }
      });

      const baseAmount = Math.floor(
        installmentInput.originalAmount / installmentInput.installmentMonths
      );
      const remainder =
        installmentInput.originalAmount -
        baseAmount * installmentInput.installmentMonths;

      const transactions: Transaction[] = [];
      for (let seq = 1; seq <= installmentInput.installmentMonths; seq++) {
        const amount = seq === 1 ? baseAmount + remainder : baseAmount;
        const base = installmentInput.purchaseDate;
        // purchaseDate는 날짜 문자열(예: "2026-08-01")을 UTC 자정으로 파싱한 값이고, 저장/조회도
        // 전부 UTC 기준(toISOString().split("T")[0])이다. 로컬 타임존 getter(getDate 등)를 쓰면
        // 서버 프로세스가 UTC보다 서쪽 시간대일 때 하루가 밀리므로 UTC getter로 계산해야 한다.
        const originalDay = base.getUTCDate();
        const targetMonthOffset = base.getUTCMonth() + seq - 1;
        const targetYear = base.getUTCFullYear() + Math.floor(targetMonthOffset / 12);
        const targetMonth = ((targetMonthOffset % 12) + 12) % 12;
        const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
        const txDate = new Date(Date.UTC(targetYear, targetMonth, Math.min(originalDay, lastDayOfMonth)));

        const transaction = await tx.transaction.create({
          data: {
            user: { connect: { userId: installmentInput.userId } },
            category: { connect: { categoryId } },
            walletId: installmentInput.cardId,
            transactionType: "EXPENSE",
            walletType: "CARD",
            amount,
            transactionDate: txDate,
            memo: installmentInput.memo ?? null,
            cardInstallment: { connect: { installmentId: installment.installmentId } },
            installmentSeq: seq,
            installmentTotalCount: installmentInput.installmentMonths,
            deletedYn: false,
            syncedAt: now,
            ...(installmentInput.syncClientId != null
              ? { syncClient: { connect: { syncClientId: installmentInput.syncClientId } } }
              : {}),
            // unique(userId, syncClientId, clientTempId) 위반 방지: 1회차만 clientTempId 설정
            clientTempId: seq === 1 ? (installmentInput.clientTempId ?? null) : null
          }
        });
        transactions.push(transaction);
      }

      // 일시불→할부 전환(#461): 원거래 삭제와 할부·회차·항목 생성을 한 트랜잭션으로 처리한다.
      // 원거래는 카드 거래라 계좌 잔액 변경이 없다.
      if (installmentInput.replaceTransactionId !== undefined) {
        await tx.transaction.update({
          where: { transactionId: installmentInput.replaceTransactionId },
          data: { deletedYn: true }
        });
      }

      return { installment, transactions };
    });
  }

  findAccountsByIds(
    ids: bigint[]
  ): Promise<Pick<Account, "accountId" | "accountName" | "deletedYn">[]> {
    return this.prisma.account.findMany({
      where: { accountId: { in: ids } },
      select: { accountId: true, accountName: true, deletedYn: true }
    });
  }

  // 이름에 키워드가 포함된 사용자의 계좌/카드(보관·삭제된 지갑 포함 — 과거 거래도 검색되어야 한다).
  async findWalletRefsByName(userId: bigint, keyword: string): Promise<WalletRef[]> {
    const [accounts, cards] = await Promise.all([
      this.prisma.account.findMany({
        where: { userId, accountName: { contains: keyword, mode: "insensitive" } },
        select: { accountId: true }
      }),
      this.prisma.card.findMany({
        where: { userId, cardName: { contains: keyword, mode: "insensitive" } },
        select: { cardId: true }
      })
    ]);
    return [
      ...accounts.map((a) => ({ walletType: "ACCOUNT" as WalletType, walletId: a.accountId })),
      ...cards.map((c) => ({ walletType: "CARD" as WalletType, walletId: c.cardId }))
    ];
  }

  findCardsByIds(
    ids: bigint[]
  ): Promise<Pick<Card, "cardId" | "cardName" | "deletedYn" | "useYn">[]> {
    return this.prisma.card.findMany({
      where: { cardId: { in: ids } },
      select: { cardId: true, cardName: true, deletedYn: true, useYn: true }
    });
  }

  findAccount(accountId: bigint, userId: bigint): Promise<Account | null> {
    return this.prisma.account.findFirst({
      where: { accountId, userId, deletedYn: false }
    });
  }

  findOwnedAccount(accountId: bigint, userId: bigint): Promise<Account | null> {
    return this.prisma.account.findFirst({
      where: { accountId, userId }
    });
  }

  findOwnedCard(cardId: bigint, userId: bigint): Promise<Card | null> {
    return this.prisma.card.findFirst({
      where: { cardId, userId }
    });
  }

  findAccountTransactionsForBalance(
    accountId: bigint,
    userId: bigint
  ): Promise<AccountBalanceTransaction[]> {
    return this.prisma.transaction.findMany({
      where: {
        userId,
        walletType: "ACCOUNT",
        walletId: accountId,
        deletedYn: false
      },
      select: {
        transactionId: true,
        transactionType: true,
        amount: true,
        transactionDate: true
      },
      orderBy: [{ transactionDate: "asc" }, { transactionId: "asc" }]
    });
  }

  findCard(cardId: bigint, userId: bigint): Promise<Card | null> {
    return this.prisma.card.findFirst({
      where: { cardId, userId, useYn: true, deletedYn: false }
    });
  }

  findCategory(categoryId: bigint, userId: bigint): Promise<Category | null> {
    return this.prisma.category.findFirst({
      where: {
        categoryId,
        OR: [{ isDefault: true }, { userId }]
      }
    });
  }

  /**
   * 나눠 등록 항목에 쓸 카테고리 정보. 기본 카테고리는 사용자별 설정(show)이 있으면 그 값을, 없으면
   * 카테고리 값을 표시 여부로 쓴다(카테고리 목록 조회와 같은 기준). 접근할 수 없는 카테고리는 결과에 없다.
   */
  async findAllocationCategories(
    categoryIds: bigint[],
    userId: bigint
  ): Promise<AllocationCategoryInfo[]> {
    const rows = await this.prisma.category.findMany({
      where: { categoryId: { in: categoryIds }, OR: [{ isDefault: true }, { userId }] },
      select: {
        categoryId: true,
        show: true,
        isDefault: true,
        categoryUserSettings: { where: { userId }, take: 1, select: { show: true } }
      }
    });
    return rows.map((row) => ({
      categoryId: row.categoryId,
      show: row.isDefault ? (row.categoryUserSettings[0]?.show ?? row.show) : row.show
    }));
  }

  /** 직접 입력한 이름과 같은 카테고리(#461). 표시 여부는 findAllocationCategories와 같은 기준이다. */
  async findCategoriesByNames(
    names: string[],
    userId: bigint
  ): Promise<Array<{ categoryId: bigint; categoryName: string; show: boolean }>> {
    const rows = await this.prisma.category.findMany({
      where: { categoryName: { in: names }, OR: [{ isDefault: true }, { userId }] },
      select: {
        categoryId: true,
        categoryName: true,
        show: true,
        isDefault: true,
        categoryUserSettings: { where: { userId }, take: 1, select: { show: true } }
      },
      orderBy: { categoryId: "asc" }
    });
    return rows.map((row) => ({
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      show: row.isDefault ? (row.categoryUserSettings[0]?.show ?? row.show) : row.show
    }));
  }

  async findDefaultIconId(providerKey: string): Promise<bigint | null> {
    const icon = await this.prisma.icon.findFirst({
      where: { isDefault: true, iconDictionary: { providerKey } },
      select: { iconId: true },
      orderBy: { iconId: "asc" }
    });
    return icon?.iconId ?? null;
  }

  /** 소유자와 무관하게 삭제되지 않은 할부를 조회한다(타인 할부는 호출하는 쪽이 AUTH_009로 구분한다). */
  findInstallmentById(installmentId: bigint): Promise<CardInstallment | null> {
    return this.prisma.cardInstallment.findFirst({ where: { installmentId, deletedYn: false } });
  }

  /**
   * 고정지출 자동등록 항목의 월별 등록 기록에 연결된 거래인지(#462). 연결은 월별 기록의 transaction_id로만
   * 판별한다. 가져오기의 원본 거래(source_transaction_id)는 연결 거래가 아니다.
   */
  async isLinkedToFixedExpenseAutoItem(transactionId: bigint): Promise<boolean> {
    const occurrence = await this.prisma.cardFixedExpenseOccurrence.findUnique({
      where: { transactionId },
      select: { occurrenceId: true }
    });
    return occurrence !== null;
  }

  /**
   * 할부 재분류(#461): 할부 행을 잠근 뒤 항목을 전체 교체하고 나눔 여부·대표 카테고리를 갱신한다.
   * 회차 거래의 날짜·금액·이자와 최초 원금은 건드리지 않으며, 회차의 카테고리만 대표 카테고리로 맞춘다
   * (처음부터 나눠 등록한 할부와 같은 저장 상태). items가 null이면 항목을 삭제하고 단일 카테고리로 되돌린다.
   */
  replaceInstallmentAllocations(
    installmentId: bigint,
    userId: bigint,
    categoryId: bigint,
    items: AllocationInput[] | null,
    splitDisplayName: string | null = null,
    newCategories?: NewCategoryPlan
  ): Promise<CardInstallment> {
    return this.prisma.$transaction(async (tx) => {
      // 같은 할부에 대한 동시 요청은 행 잠금으로 직렬 처리하고 마지막 저장을 반영한다.
      await tx.$queryRaw`SELECT installment_id FROM "CARD_INSTALLMENT" WHERE installment_id = ${installmentId} FOR UPDATE`;
      await tx.cardInstallmentItem.deleteMany({ where: { installmentId } });
      const resolveId = await createPlannedCategories(tx, newCategories);
      const representativeId = resolveId(categoryId);
      if (items) {
        await tx.cardInstallmentItem.createMany({
          data: items.map((item, index) => ({
            installmentId,
            userId,
            categoryId: resolveId(item.categoryId),
            amount: item.amount,
            itemName: item.itemName,
            sortOrder: index + 1
          }))
        });
      }
      await tx.transaction.updateMany({
        where: { installmentId, deletedYn: false },
        data: { categoryId: representativeId }
      });
      return tx.cardInstallment.update({
        where: { installmentId },
        // 나눔 해제(items=null)이면 표시 이름도 삭제한다.
        data: {
          categoryId: representativeId,
          categorySplitYn: items !== null,
          splitDisplayName: items !== null ? splitDisplayName : null
        }
      });
    });
  }

  async sumCardExpense(
    userId: bigint,
    walletId: bigint,
    startDate?: Date,
    endDate?: Date,
    visibleUntil?: Date
  ): Promise<number> {
    const dateFilter: Prisma.DateTimeFilter | undefined =
      startDate || endDate
        ? {
            ...(startDate ? { gte: startDate } : {}),
            ...(endDate ? { lte: endDate } : {})
          }
        : undefined;

    const result = await this.prisma.transaction.aggregate({
      where: {
        userId,
        walletType: "CARD",
        walletId,
        transactionType: "EXPENSE",
        deletedYn: false,
        ...(dateFilter ? { transactionDate: dateFilter } : {}),
        ...(visibleUntil ? visibleUntilFilter(visibleUntil) : {})
      },
      _sum: { amount: true }
    });

    return result._sum.amount?.toNumber() ?? 0;
  }

  create(input: CreateTransactionInput): Promise<Transaction> {
    // 직접 입력 카테고리(#461)가 있으면 카테고리 생성과 결제 저장을 한 트랜잭션으로 묶는다.
    if (input.newCategories) {
      return this.prisma.$transaction(async (tx) => {
        const resolveId = await createPlannedCategories(tx, input.newCategories);
        return this.createRow(tx, {
          ...input,
          categoryId: resolveId(input.categoryId),
          allocations: input.allocations?.map((item) => ({
            ...item,
            categoryId: resolveId(item.categoryId)
          }))
        });
      });
    }
    return this.createRow(this.prisma, input);
  }

  private createRow(
    client: Prisma.TransactionClient,
    input: CreateTransactionInput
  ): Promise<Transaction> {
    // 나눠 등록(#461): 중첩 쓰기는 Prisma가 하나의 트랜잭션으로 처리하므로 결제만 저장되는 상태가 생기지 않는다.
    return client.transaction.create({
      data: {
        ...(input.allocations
          ? {
              categorySplitYn: true,
              splitDisplayName: input.splitDisplayName ?? null,
              transactionItems: {
                createMany: {
                  data: input.allocations.map((item, index) => ({
                    userId: input.userId,
                    categoryId: item.categoryId,
                    amount: item.amount,
                    itemName: item.itemName,
                    sortOrder: index + 1
                  }))
                }
              }
            }
          : {}),
        user: { connect: { userId: input.userId } },
        category: { connect: { categoryId: input.categoryId } },
        walletId: input.walletId,
        transactionType: input.transactionType,
        walletType: input.walletType,
        amount: input.amount,
        transactionDate: input.transactionDate,
        memo: input.memo ?? null,
        ...(input.installmentId
          ? { cardInstallment: { connect: { installmentId: input.installmentId } } }
          : {}),
        installmentSeq: input.installmentSeq ?? null,
        installmentTotalCount: input.installmentTotalCount ?? null,
        fixedExpenseYn: input.fixedExpenseYn ?? false,
        deletedYn: false,
        syncedAt: input.syncedAt ?? null,
        ...(input.syncClientId != null
          ? { syncClient: { connect: { syncClientId: input.syncClientId } } }
          : {}),
        clientTempId: input.clientTempId ?? null
      }
    });
  }

  createWithAccountBalanceUpdate(
    input: CreateTransactionInput,
    accountId: bigint,
    balanceDelta: number
  ): Promise<Transaction> {
    return this.prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.create({
        data: {
          user: { connect: { userId: input.userId } },
          category: { connect: { categoryId: input.categoryId } },
          walletId: input.walletId,
          transactionType: input.transactionType,
          walletType: input.walletType,
          amount: input.amount,
          transactionDate: input.transactionDate,
          memo: input.memo ?? null,
          nextMonthCashYn: input.nextMonthCashYn ?? false,
          deletedYn: false,
          syncedAt: input.syncedAt ?? null,
          ...(input.syncClientId != null
            ? { syncClient: { connect: { syncClientId: input.syncClientId } } }
            : {}),
          clientTempId: input.clientTempId ?? null
        }
      });
      if (balanceDelta < 0) {
        const updated = await tx.account.update({
          where: { accountId },
          data: { currentBalance: { increment: balanceDelta } },
          select: { currentBalance: true, allowNegativeBalance: true, negativeBalanceLimit: true }
        });
        const minimum = updated.allowNegativeBalance ? -updated.negativeBalanceLimit.toNumber() : 0;
        if (updated.currentBalance.toNumber() < minimum) {
          throw new BalanceViolationError();
        }
      } else {
        await tx.account.update({
          where: { accountId },
          data: { currentBalance: { increment: balanceDelta } }
        });
      }
      return transaction;
    });
  }

  updateWithBalances(
    transactionId: bigint,
    updateData: Prisma.TransactionUpdateInput,
    balanceChanges: Array<{ accountId: bigint; delta: number }>,
    allocationChange?: AllocationChange,
    newCategories?: NewCategoryPlan
  ): Promise<Transaction> {
    return this.prisma.$transaction(async (tx) => {
      const resolveId = await createPlannedCategories(tx, newCategories);
      const categoryRef = updateData.category?.connect?.categoryId;
      const transaction = await tx.transaction.update({
        where: { transactionId },
        data:
          newCategories && categoryRef !== undefined
            ? {
                ...updateData,
                category: { connect: { categoryId: resolveId(BigInt(categoryRef)) } }
              }
            : updateData
      });
      // 나눠 등록 항목(#461)은 전체 교체한다. 결제와 항목은 한 트랜잭션으로 수정한다.
      if (allocationChange) {
        await tx.transactionItem.deleteMany({ where: { transactionId } });
        if (allocationChange.items) {
          await tx.transactionItem.createMany({
            data: allocationChange.items.map((item, index) => ({
              transactionId,
              userId: allocationChange.userId,
              categoryId: resolveId(item.categoryId),
              amount: item.amount,
              itemName: item.itemName,
              sortOrder: index + 1
            }))
          });
        }
      }
      for (const change of balanceChanges) {
        if (change.delta < 0) {
          const updated = await tx.account.update({
            where: { accountId: change.accountId },
            data: { currentBalance: { increment: change.delta } },
            select: { currentBalance: true, allowNegativeBalance: true, negativeBalanceLimit: true }
          });
          const minimum = updated.allowNegativeBalance
            ? -updated.negativeBalanceLimit.toNumber()
            : 0;
          if (updated.currentBalance.toNumber() < minimum) {
            throw new BalanceViolationError();
          }
        } else {
          await tx.account.update({
            where: { accountId: change.accountId },
            data: { currentBalance: { increment: change.delta } }
          });
        }
      }
      return transaction;
    });
  }

  async softDeleteInstallment(installmentId: bigint, userId: bigint): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.transaction.updateMany({
        where: { installmentId, userId, deletedYn: false },
        data: { deletedYn: true }
      }),
      this.prisma.cardInstallment.update({
        where: { installmentId },
        data: { deletedYn: true }
      })
    ]);
  }

  softDeleteWithBalance(
    transactionId: bigint,
    balanceChange?: { accountId: bigint; delta: number }
  ): Promise<Transaction> {
    return this.prisma.$transaction(async (tx) => {
      if (balanceChange) {
        if (balanceChange.delta < 0) {
          const updated = await tx.account.update({
            where: { accountId: balanceChange.accountId },
            data: { currentBalance: { increment: balanceChange.delta } },
            select: { currentBalance: true, allowNegativeBalance: true, negativeBalanceLimit: true }
          });
          const minimum = updated.allowNegativeBalance
            ? -updated.negativeBalanceLimit.toNumber()
            : 0;
          if (updated.currentBalance.toNumber() < minimum) {
            throw new BalanceViolationError();
          }
        } else {
          await tx.account.update({
            where: { accountId: balanceChange.accountId },
            data: { currentBalance: { increment: balanceChange.delta } }
          });
        }
      }
      return tx.transaction.update({
        where: { transactionId },
        data: { deletedYn: true }
      });
    });
  }
}
