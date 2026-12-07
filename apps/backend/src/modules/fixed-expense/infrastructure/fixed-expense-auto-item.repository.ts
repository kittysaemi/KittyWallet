import { Injectable } from "@nestjs/common";
import {
  Card,
  CardFixedExpenseAutoItem,
  Category,
  FixedExpenseAutoItemStatus,
  Prisma
} from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";

const AUTO_ITEM_INCLUDE = {
  card: { select: { cardName: true } },
  category: { select: { categoryName: true } }
} satisfies Prisma.CardFixedExpenseAutoItemInclude;

export type FixedExpenseAutoItemWithRefs = CardFixedExpenseAutoItem &
  Prisma.CardFixedExpenseAutoItemGetPayload<{ include: typeof AUTO_ITEM_INCLUDE }>;

export type CategoryWithUserSetting = Category & { categoryUserSettings: { show: boolean }[] };

export interface CreateFixedExpenseAutoItemInput {
  userId: bigint;
  cardId: bigint;
  categoryId: bigint;
  name: string;
  amount: number;
  paymentDay: number;
  memo: string | null;
  firstTargetMonth: Date;
  sourceTransactionId?: bigint | null;
  /** 등록 예정 대상 월(만든 달의 1일). 가져오기·직접 추가 공통. */
  pendingMonth?: Date | null;
}

export interface UpdateFixedExpenseAutoItemInput {
  name?: string;
  cardId?: bigint;
  categoryId?: bigint;
  amount?: number;
  paymentDay?: number;
  memo?: string | null;
  status?: FixedExpenseAutoItemStatus;
  removedAt?: Date | null;
}

// CARD_FIXED_EXPENSE_AUTO_ITEM 조회·등록·수정·상태 변경(Repository정책.md). 자동등록 항목 행은 물리 삭제하지 않는다.
// 자동등록 항목 값 검증에 쓰는 카드·카테고리·사용자 설정 조회도 이 모듈 안에서 직접 수행한다(모듈 간 Repository 참조 금지).
@Injectable()
export class FixedExpenseAutoItemRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getUserTimezoneSetting(userId: bigint): Promise<unknown> {
    const setting = await this.prisma.userSetting.findUnique({
      where: { userId_settingKey: { userId, settingKey: "timezone" } },
      select: { settingValue: true }
    });
    return setting?.settingValue ?? null;
  }

  findMany(
    userId: bigint,
    statuses: FixedExpenseAutoItemStatus[]
  ): Promise<FixedExpenseAutoItemWithRefs[]> {
    return this.prisma.cardFixedExpenseAutoItem.findMany({
      where: { userId, status: { in: statuses } },
      include: AUTO_ITEM_INCLUDE,
      orderBy: [{ autoItemId: "asc" }]
    });
  }

  /** 제거된 자동등록 항목도 조회한다. 사용자 소유가 아니면 null. */
  findById(autoItemId: bigint, userId: bigint): Promise<FixedExpenseAutoItemWithRefs | null> {
    return this.prisma.cardFixedExpenseAutoItem.findFirst({
      where: { autoItemId, userId },
      include: AUTO_ITEM_INCLUDE
    });
  }

  /** 여러 자동등록 항목을 한 트랜잭션으로 만든다. 하나라도 실패하면 전체가 롤백된다. */
  createMany(inputs: CreateFixedExpenseAutoItemInput[]): Promise<FixedExpenseAutoItemWithRefs[]> {
    return this.prisma.$transaction(async (tx) => {
      const created: FixedExpenseAutoItemWithRefs[] = [];
      for (const input of inputs) {
        created.push(
          await tx.cardFixedExpenseAutoItem.create({
            data: {
              userId: input.userId,
              cardId: input.cardId,
              categoryId: input.categoryId,
              name: input.name,
              amount: input.amount,
              paymentDay: input.paymentDay,
              memo: input.memo,
              status: "ACTIVE",
              firstTargetMonth: input.firstTargetMonth,
              sourceTransactionId: input.sourceTransactionId ?? null,
              pendingMonth: input.pendingMonth ?? null
            },
            include: AUTO_ITEM_INCLUDE
          })
        );
      }
      return created;
    });
  }

  /**
   * 제거되지 않은 자동등록 항목만 수정한다. 동시에 제거된 자동등록 항목을 덮어쓰지 않도록 조건부 갱신이며,
   * 갱신 대상이 없으면 false를 돌려준다.
   */
  async updateNotRemoved(
    autoItemId: bigint,
    userId: bigint,
    data: UpdateFixedExpenseAutoItemInput
  ): Promise<boolean> {
    const result = await this.prisma.cardFixedExpenseAutoItem.updateMany({
      where: { autoItemId, userId, status: { not: "REMOVED" } },
      data
    });
    return result.count > 0;
  }

  /** 사용자가 가져오기로 이미 자동등록 항목을 만든 원본 거래 ID(제거된 자동등록 항목은 제외). */
  async findImportedSourceTransactionIds(
    userId: bigint,
    transactionIds: bigint[]
  ): Promise<Set<string>> {
    if (transactionIds.length === 0) {
      return new Set();
    }
    const autoItems = await this.prisma.cardFixedExpenseAutoItem.findMany({
      where: {
        userId,
        sourceTransactionId: { in: transactionIds },
        status: { not: "REMOVED" }
      },
      select: { sourceTransactionId: true }
    });
    return new Set(autoItems.map((r) => String(r.sourceTransactionId)));
  }

  /** 삭제·사용 안 함 상태도 구분할 수 있도록 상태와 무관하게 사용자 소유 카드를 조회한다. */
  findCard(cardId: bigint, userId: bigint): Promise<Card | null> {
    return this.prisma.card.findFirst({ where: { cardId, userId } });
  }

  /** 기본 카테고리 또는 사용자 카테고리. 사용자별 숨김 설정을 함께 읽는다. */
  findCategory(categoryId: bigint, userId: bigint): Promise<CategoryWithUserSetting | null> {
    return this.prisma.category.findFirst({
      where: { categoryId, OR: [{ isDefault: true }, { userId }] },
      include: { categoryUserSettings: { where: { userId }, select: { show: true } } }
    });
  }
}
