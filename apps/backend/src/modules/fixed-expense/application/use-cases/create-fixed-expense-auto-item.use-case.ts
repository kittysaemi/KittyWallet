import { Injectable } from "@nestjs/common";
import {
  assertPaymentDay,
  assertAutoItemAmount,
  normalizeAutoItemMemo,
  normalizeAutoItemName
} from "../../domain/fixed-expense-auto-item-policy";
import { calcFirstTargetMonth, toMonthStart } from "../../domain/fixed-expense-month";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseAutoItemObject, toAutoItem } from "../fixed-expense-auto-item.mapper";
import { FixedExpenseAutoItemValidator } from "../fixed-expense-auto-item.validator";
import { getUserToday } from "../fixed-expense-user-today";

export interface CreateFixedExpenseAutoItemCommand {
  userId: bigint;
  name: string;
  cardId: bigint;
  categoryId: bigint;
  amount: number;
  paymentDay: number;
  memo?: string;
}

// 자동등록 항목 직접 추가. 단일 카테고리만 허용하며 새 거래·월별 기록은 만들지 않는다(거래정책.md 10.2).
// 가져오기와 같이 만든 달(pending_month)을 기록해 그 달 목록 행을 "등록 예정"으로 표시한다(10.4).
// 기존 자동화 사용 여부(`fixed_expense_auto_enabled`)는 건드리지 않고 보존한다.
@Injectable()
export class CreateFixedExpenseAutoItemUseCase {
  constructor(
    private readonly autoItemRepository: FixedExpenseAutoItemRepository,
    private readonly validator: FixedExpenseAutoItemValidator
  ) {}

  async execute(command: CreateFixedExpenseAutoItemCommand): Promise<FixedExpenseAutoItemObject> {
    const name = normalizeAutoItemName(command.name);
    assertAutoItemAmount(command.amount);
    assertPaymentDay(command.paymentDay);
    const memo = normalizeAutoItemMemo(command.memo);
    await this.validator.assertCardUsable(command.cardId, command.userId);
    await this.validator.assertCategoryUsable(command.categoryId, command.userId);

    const today = await getUserToday(this.autoItemRepository, command.userId);
    const [created] = await this.autoItemRepository.createMany([
      {
        userId: command.userId,
        cardId: command.cardId,
        categoryId: command.categoryId,
        name,
        amount: command.amount,
        paymentDay: command.paymentDay,
        memo,
        firstTargetMonth: calcFirstTargetMonth(today),
        pendingMonth: toMonthStart(today)
      }
    ]);
    return toAutoItem(created);
  }
}
