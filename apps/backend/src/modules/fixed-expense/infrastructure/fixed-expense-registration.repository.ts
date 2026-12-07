import { Injectable } from "@nestjs/common";
import {
  CardFixedExpenseAutoItem,
  FixedExpenseOccurrenceOrigin,
  Prisma
} from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";

export interface RegisterMonthInput {
  autoItemId: bigint;
  userId: bigint;
  cardId: bigint;
  categoryId: bigint;
  amount: Prisma.Decimal | number;
  memo: string | null;
  /** 대상 월(해당 월 1일, UTC 자정) */
  targetMonth: Date;
  /** 예정 결제일(UTC 자정). 거래일로 기록한다. */
  scheduledDate: Date;
  origin: FixedExpenseOccurrenceOrigin;
  /**
   * 사용자가 거래를 삭제해 CANCELLED가 된 달을 다시 등록할지.
   * 등록 버튼은 true(같은 기록을 등록됨으로 되돌린다), 1일 00:00 자동등록은 false(자동으로 새로 등록하지 않는다).
   */
  reviveCancelled: boolean;
  now: Date;
}

export type RegisterMonthResult =
  | { kind: "CREATED"; occurrenceId: bigint; transactionId: bigint }
  | { kind: "ALREADY_REGISTERED"; occurrenceId: bigint; transactionId: bigint | null }
  | { kind: "SKIPPED_CANCELLED"; occurrenceId: bigint };

export type EngineTarget = CardFixedExpenseAutoItem & {
  card: { deletedYn: boolean; useYn: boolean };
};

// 자동등록 항목의 월별 거래·기록 생성(거래정책.md 10.3~10.5, 모듈정의.md 14.3).
// 거래와 월별 기록은 한 트랜잭션으로 만들고, 계정 단위 advisory lock으로 같은 계정의 월별 등록을 직렬화한다.
@Injectable()
export class FixedExpenseRegistrationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** 상태가 ACTIVE이고 첫 대상 월이 지난 자동등록 항목(사용자 목록 지정). 카드 상태를 함께 읽는다. */
  findActiveTargets(userIds: bigint[], targetMonth: Date): Promise<EngineTarget[]> {
    if (userIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.cardFixedExpenseAutoItem.findMany({
      where: {
        userId: { in: userIds },
        status: "ACTIVE",
        firstTargetMonth: { lte: targetMonth }
      },
      include: { card: { select: { deletedYn: true, useYn: true } } },
      orderBy: [{ userId: "asc" }, { autoItemId: "asc" }]
    });
  }

  async registerMonth(input: RegisterMonthInput): Promise<RegisterMonthResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 같은 계정의 월별 등록 직렬화. 트랜잭션이 끝나면 자동으로 풀린다.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fixed-expense:${input.userId}`}, 0))`;

        const existing = await tx.cardFixedExpenseOccurrence.findUnique({
          where: {
            autoItemId_targetMonth: {
              autoItemId: input.autoItemId,
              targetMonth: input.targetMonth
            }
          },
          include: { transaction: { select: { deletedYn: true } } }
        });

        if (existing) {
          const linked =
            existing.status === "REGISTERED" &&
            existing.transactionId !== null &&
            existing.transaction !== null &&
            !existing.transaction.deletedYn;
          if (linked) {
            return {
              kind: "ALREADY_REGISTERED" as const,
              occurrenceId: existing.occurrenceId,
              transactionId: existing.transactionId
            };
          }
          if (!input.reviveCancelled) {
            return { kind: "SKIPPED_CANCELLED" as const, occurrenceId: existing.occurrenceId };
          }
        }

        const transaction = await tx.transaction.create({
          data: {
            userId: input.userId,
            walletId: input.cardId,
            categoryId: input.categoryId,
            walletType: "CARD",
            transactionType: "EXPENSE",
            amount: input.amount,
            memo: input.memo,
            transactionDate: input.scheduledDate,
            fixedExpenseYn: true,
            autoRegisteredYn: true,
            deletedYn: false,
            syncedAt: input.now
          }
        });

        const occurrence = existing
          ? await tx.cardFixedExpenseOccurrence.update({
              where: { occurrenceId: existing.occurrenceId },
              data: {
                status: "REGISTERED",
                transactionId: transaction.transactionId,
                scheduledDate: input.scheduledDate,
                origin: input.origin
              }
            })
          : await tx.cardFixedExpenseOccurrence.create({
              data: {
                autoItemId: input.autoItemId,
                userId: input.userId,
                targetMonth: input.targetMonth,
                scheduledDate: input.scheduledDate,
                status: "REGISTERED",
                transactionId: transaction.transactionId,
                origin: input.origin
              }
            });

        return {
          kind: "CREATED" as const,
          occurrenceId: occurrence.occurrenceId,
          transactionId: transaction.transactionId
        };
      });
    } catch (error) {
      // 락을 우회한 동시 요청이 유니크(자동등록 항목+대상 월)를 먼저 채운 경우도 같은 중복 결과로 돌려준다.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existing = await this.prisma.cardFixedExpenseOccurrence.findUnique({
          where: {
            autoItemId_targetMonth: {
              autoItemId: input.autoItemId,
              targetMonth: input.targetMonth
            }
          }
        });
        if (existing) {
          return {
            kind: "ALREADY_REGISTERED",
            occurrenceId: existing.occurrenceId,
            transactionId: existing.transactionId
          };
        }
      }
      throw error;
    }
  }

  /** 연결 거래의 거래일만 바꾼다. 삭제된 거래는 바꾸지 않는다. */
  async updateTransactionDate(
    transactionId: bigint,
    userId: bigint,
    transactionDate: Date
  ): Promise<boolean> {
    const result = await this.prisma.transaction.updateMany({
      where: { transactionId, userId, deletedYn: false },
      data: { transactionDate }
    });
    return result.count > 0;
  }
}
