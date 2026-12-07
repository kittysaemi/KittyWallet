import { Injectable } from "@nestjs/common";
import { CardFixedExpenseOccurrence, Prisma } from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";

const OCCURRENCE_INCLUDE = {
  transaction: {
    select: { transactionId: true, transactionDate: true, deletedYn: true, autoRegisteredYn: true }
  }
} satisfies Prisma.CardFixedExpenseOccurrenceInclude;

export type FixedExpenseOccurrenceWithTransaction = CardFixedExpenseOccurrence &
  Prisma.CardFixedExpenseOccurrenceGetPayload<{ include: typeof OCCURRENCE_INCLUDE }>;

// CARD_FIXED_EXPENSE_OCCURRENCE 조회·취소(Repository정책.md). 기록 생성·연결은 FixedExpenseRegistrationRepository가
// 거래와 한 트랜잭션으로 처리한다.
@Injectable()
export class FixedExpenseOccurrenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** 이번 달(해당 월 1일) 대상 월 기록. 자동등록 항목별로 한 건 이하다. */
  findByTargetMonth(
    userId: bigint,
    autoItemIds: bigint[],
    targetMonth: Date
  ): Promise<FixedExpenseOccurrenceWithTransaction[]> {
    if (autoItemIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.cardFixedExpenseOccurrence.findMany({
      where: { userId, autoItemId: { in: autoItemIds }, targetMonth },
      include: OCCURRENCE_INCLUDE
    });
  }

  /** 사용자 소유 월별 기록과 연결 거래. 다른 사용자의 기록은 null이다. */
  findOwned(
    occurrenceId: bigint,
    userId: bigint
  ): Promise<FixedExpenseOccurrenceWithTransaction | null> {
    return this.prisma.cardFixedExpenseOccurrence.findFirst({
      where: { occurrenceId, userId },
      include: OCCURRENCE_INCLUDE
    });
  }

  /** 연결 거래가 삭제되면 해당 월 기록을 CANCELLED로 바꾼다. 기록이 없으면 아무것도 하지 않는다. */
  async cancelByTransactionId(userId: bigint, transactionId: bigint): Promise<number> {
    const result = await this.prisma.cardFixedExpenseOccurrence.updateMany({
      where: { userId, transactionId, status: "REGISTERED" },
      data: { status: "CANCELLED" }
    });
    return result.count;
  }
}
