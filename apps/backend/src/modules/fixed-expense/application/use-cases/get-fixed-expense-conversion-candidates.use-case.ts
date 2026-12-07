import { Injectable } from "@nestjs/common";
import { formatDate, toMonthEnd, toMonthStart } from "../../domain/fixed-expense-month";
import { FixedExpenseConversionRepository } from "../../infrastructure/fixed-expense-conversion.repository";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";
import { getUserToday } from "../fixed-expense-user-today";

export interface FixedExpenseConversionCandidate {
  source_transaction_id: number;
  card_id: number;
  card_name: string;
  category_id: number;
  category_name: string;
  amount: number;
  memo: string | null;
  transaction_date: string;
  category_split_yn: boolean;
}

// 이번 달 거래에서 가져오기 후보 조회(읽기 전용, 거래API.md). 거래일이 이번 달(사용자 timezone 기준)이고
// 자동 등록되었거나 이미 가져온 거래가 아닌 것만 돌려준다. 서버는 후보를 묶거나 자동등록 항목으로 바꾸지 않으며 사용자가 고른 거래만
// auto-items/import로 가져온다. 거래일 내림차순.
@Injectable()
export class GetFixedExpenseConversionCandidatesUseCase {
  constructor(
    private readonly conversionRepository: FixedExpenseConversionRepository,
    private readonly autoItemRepository: FixedExpenseAutoItemRepository
  ) {}

  async execute(userId: bigint): Promise<{ items: FixedExpenseConversionCandidate[] }> {
    const today = await getUserToday(this.autoItemRepository, userId);
    const monthStart = toMonthStart(today);
    const candidates = await this.conversionRepository.findCandidates(
      userId,
      monthStart,
      toMonthEnd(monthStart)
    );
    const cardIds = Array.from(new Set(candidates.map((c) => String(c.walletId)))).map((id) =>
      BigInt(id)
    );

    const cards = await this.conversionRepository.findCardsByIds(userId, cardIds);
    const cardMap = new Map(cards.map((card) => [String(card.cardId), card]));

    return {
      items: candidates.map((candidate) => ({
        source_transaction_id: Number(candidate.transactionId),
        card_id: Number(candidate.walletId),
        card_name: cardMap.get(String(candidate.walletId))?.cardName ?? "",
        category_id: Number(candidate.categoryId),
        category_name: candidate.category.categoryName,
        amount: candidate.amount.toNumber(),
        memo: candidate.memo,
        transaction_date: formatDate(candidate.transactionDate),
        category_split_yn: candidate.categorySplitYn
      }))
    };
  }
}
