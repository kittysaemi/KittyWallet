import { HttpStatus, Injectable } from "@nestjs/common";
import { AppException } from "../../../../common/exceptions/app.exception";
import { calcFirstTargetMonth, toMonthEnd, toMonthStart } from "../../domain/fixed-expense-month";
import {
  assertPaymentDay,
  assertAutoItemAmount,
  defaultImportedAutoItemName,
  normalizeAutoItemMemo,
  normalizeAutoItemName,
  transactionNotEligibleError,
  transactionSplitError
} from "../../domain/fixed-expense-auto-item-policy";
import { FixedExpenseConversionRepository } from "../../infrastructure/fixed-expense-conversion.repository";
import {
  CreateFixedExpenseAutoItemInput,
  FixedExpenseAutoItemRepository
} from "../../infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseAutoItemObject, toAutoItem } from "../fixed-expense-auto-item.mapper";
import { FixedExpenseAutoItemValidator } from "../fixed-expense-auto-item.validator";
import { getUserToday } from "../fixed-expense-user-today";

export interface ImportFixedExpenseAutoItemObjectCommand {
  sourceTransactionId: bigint;
  name?: string;
  paymentDay?: number;
}

export interface ImportFixedExpenseAutoItemsCommand {
  userId: bigint;
  items: ImportFixedExpenseAutoItemObjectCommand[];
}

// 이번 달 거래에서 자동등록 항목으로 가져오기(거래정책.md 10.2·10.9).
// - 사용자가 후보 목록에서 고른 거래만 자동등록 항목으로 만든다. 서버가 임의로 거래를 자동등록 항목으로 바꾸지 않는다.
// - 새 거래·월별 기록은 만들지 않는다. 원본 거래는 source_transaction_id로 참조만 한다.
//   등록 예정 대상 월(pending_month, 만든 달)만 기록해 그 달 목록 행을 "등록 예정"으로 표시한다(원본 거래와 월별 기록은 연결하지 않는다).
// - 한 건이라도 오류이면 전체를 만들지 않는다(검증 후 한 트랜잭션으로 생성).
@Injectable()
export class ImportFixedExpenseAutoItemsUseCase {
  constructor(
    private readonly autoItemRepository: FixedExpenseAutoItemRepository,
    private readonly conversionRepository: FixedExpenseConversionRepository,
    private readonly validator: FixedExpenseAutoItemValidator
  ) {}

  async execute(
    command: ImportFixedExpenseAutoItemsCommand
  ): Promise<{ items: FixedExpenseAutoItemObject[] }> {
    const { userId, items } = command;
    const ids = items.map((item) => item.sourceTransactionId);
    if (items.length === 0 || new Set(ids.map(String)).size !== ids.length) {
      throw new AppException(
        "VALIDATION_001",
        "가져올 거래 목록이 올바르지 않습니다.",
        HttpStatus.BAD_REQUEST
      );
    }

    const [sources, importedIds, today] = await Promise.all([
      this.conversionRepository.findSourceTransactions(userId, ids),
      this.autoItemRepository.findImportedSourceTransactionIds(userId, ids),
      getUserToday(this.autoItemRepository, userId)
    ]);
    const sourceMap = new Map(sources.map((source) => [String(source.transactionId), source]));
    const firstTargetMonth = calcFirstTargetMonth(today);
    const monthStart = toMonthStart(today);
    const monthEnd = toMonthEnd(monthStart);

    const inputs: CreateFixedExpenseAutoItemInput[] = [];
    for (const item of items) {
      const key = String(item.sourceTransactionId);
      const source = sourceMap.get(key);
      if (!source) {
        throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
      }
      // 삭제되었거나 이번 달 거래가 아니거나 카드 일시불 지출이 아니면 가져올 수 없다. 시스템이 자동 등록한 거래와
      // 이미 자동등록 항목으로 가져온 거래도 가져올 수 없다(거래API.md 가져오기, FIXED_003).
      if (
        source.deletedYn ||
        source.transactionDate < monthStart ||
        source.transactionDate > monthEnd ||
        source.walletType !== "CARD" ||
        source.transactionType !== "EXPENSE" ||
        source.installmentId !== null ||
        source.autoRegisteredYn ||
        source.fixedExpenseOccurrence !== null ||
        importedIds.has(key)
      ) {
        throw transactionNotEligibleError();
      }
      if (source.categorySplitYn) {
        throw transactionSplitError();
      }

      await this.validator.assertCardUsable(source.walletId, userId);
      const category = await this.validator.assertCategoryUsable(source.categoryId, userId);

      const paymentDay = item.paymentDay ?? source.transactionDate.getUTCDate();
      assertPaymentDay(paymentDay);
      const amount = source.amount.toNumber();
      assertAutoItemAmount(amount);

      inputs.push({
        userId,
        cardId: source.walletId,
        categoryId: source.categoryId,
        name: normalizeAutoItemName(
          item.name ?? defaultImportedAutoItemName(source.memo, category.categoryName)
        ),
        amount,
        paymentDay,
        memo: normalizeAutoItemMemo(source.memo),
        firstTargetMonth,
        sourceTransactionId: source.transactionId,
        // 만든 달(사용자 timezone 기준 이번 달 1일). 그 달 목록 행을 "등록 예정"으로 표시하는 데만 쓴다.
        pendingMonth: monthStart
      });
    }

    const created = await this.autoItemRepository.createMany(inputs);
    return { items: created.map(toAutoItem) };
  }
}
