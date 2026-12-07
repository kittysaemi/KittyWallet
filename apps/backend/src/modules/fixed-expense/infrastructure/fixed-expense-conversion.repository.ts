import { Injectable } from "@nestjs/common";
import { Card, Category, Transaction } from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";

export type ConversionCandidateRow = Transaction & { category: Category };

export type ImportSourceTransactionRow = Transaction & {
  fixedExpenseOccurrence: { occurrenceId: bigint } | null;
};

// 이번 달 거래에서 가져오기 후보 조회(읽기 전용, 거래정책.md 10.9, 거래API.md 후보 조회).
@Injectable()
export class FixedExpenseConversionRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 이번 달의 삭제되지 않은 단일 카테고리 카드 일시불 지출 중 가져올 수 있는 거래. 거래일 내림차순.
   * 나눠 등록(#461)한 거래는 단일 카테고리로 정리하기 전에는 제외한다.
   * 시스템이 자동 등록한 거래(`auto_registered_yn=true` 또는 월별 기록 연결)와 이미 가져온 거래
   * (제거되지 않은 자동등록 항목의 `source_transaction_id`)는 제외한다. `fixed_expense_yn`은 조건이 아니다.
   * monthStart·monthEnd는 사용자 timezone 기준 이번 달의 첫날·말일(UTC 자정 Date)이다.
   */
  findCandidates(
    userId: bigint,
    monthStart: Date,
    monthEnd: Date
  ): Promise<ConversionCandidateRow[]> {
    return this.prisma.transaction.findMany({
      where: {
        userId,
        transactionDate: { gte: monthStart, lte: monthEnd },
        deletedYn: false,
        walletType: "CARD",
        transactionType: "EXPENSE",
        installmentId: null,
        categorySplitYn: false,
        autoRegisteredYn: false,
        fixedExpenseOccurrence: { is: null },
        fixedExpenseAutoItemsAsSource: { none: { status: { not: "REMOVED" } } }
      },
      include: { category: true },
      orderBy: [{ transactionDate: "desc" }, { transactionId: "desc" }]
    });
  }

  /** 가져오기 대상 거래. 삭제된 거래도 포함해 "없음"과 "가져올 수 없음"을 구분한다. */
  findSourceTransactions(
    userId: bigint,
    transactionIds: bigint[]
  ): Promise<ImportSourceTransactionRow[]> {
    return this.prisma.transaction.findMany({
      where: { userId, transactionId: { in: transactionIds } },
      include: { fixedExpenseOccurrence: { select: { occurrenceId: true } } }
    });
  }

  /** 카드 이름 표시를 위해 삭제된 카드도 함께 조회한다. */
  findCardsByIds(userId: bigint, cardIds: bigint[]): Promise<Card[]> {
    if (cardIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.card.findMany({ where: { userId, cardId: { in: cardIds } } });
  }
}
