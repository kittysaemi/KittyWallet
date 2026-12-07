import { Injectable } from "@nestjs/common";
import {
  autoItemInvalidError,
  autoItemMissingError,
  autoItemNotRegisterableError,
  monthAlreadyRegisteredError
} from "../../domain/fixed-expense-auto-item-policy";
import {
  formatDate,
  formatTargetMonth,
  resolveScheduledDate,
  toMonthStart
} from "../../domain/fixed-expense-month";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseRegistrationRepository } from "../../infrastructure/fixed-expense-registration.repository";
import { getUserToday } from "../fixed-expense-user-today";

export interface RegisterFixedExpenseThisMonthResult {
  occurrence_id: number;
  auto_item_id: number;
  target_month: string;
  scheduled_date: string;
  origin: "MANUAL";
  transaction_id: number;
  transaction_date: string;
}

// 등록 버튼(거래API.md 이번 달 등록, 거래정책.md 10.4). 선택한 자동등록 항목의 이번 달 거래 한 건만 만든다.
// 거래일은 누른 날이 아니라 원래 예정 결제일이며, 이미 이번 달 거래가 있으면 새로 만들지 않고 H0005를 돌려준다.
@Injectable()
export class RegisterFixedExpenseThisMonthUseCase {
  constructor(
    private readonly autoItemRepository: FixedExpenseAutoItemRepository,
    private readonly registrationRepository: FixedExpenseRegistrationRepository
  ) {}

  async execute(userId: bigint, autoItemId: bigint): Promise<RegisterFixedExpenseThisMonthResult> {
    const autoItem = await this.autoItemRepository.findById(autoItemId, userId);
    if (!autoItem) {
      throw autoItemMissingError();
    }
    // 일시중지·삭제된 항목은 등록할 수 없다(H0006).
    if (autoItem.status !== "ACTIVE") {
      throw autoItemNotRegisterableError();
    }
    const card = await this.autoItemRepository.findCard(autoItem.cardId, userId);
    if (!card || card.deletedYn || !card.useYn) {
      throw autoItemInvalidError();
    }

    const today = await getUserToday(this.autoItemRepository, userId);
    const targetMonth = toMonthStart(today);
    const scheduledDate = resolveScheduledDate(targetMonth, autoItem.paymentDay);

    // 만든 달(pending_month가 이번 달)의 항목은 새 거래를 만들지 않고 H0005를 돌려준다(거래API.md 이번 달 등록).
    if (autoItem.pendingMonth && autoItem.pendingMonth.getTime() === targetMonth.getTime()) {
      throw monthAlreadyRegisteredError({ auto_item_id: Number(autoItem.autoItemId) });
    }

    const result = await this.registrationRepository.registerMonth({
      autoItemId: autoItem.autoItemId,
      userId,
      cardId: autoItem.cardId,
      categoryId: autoItem.categoryId,
      amount: autoItem.amount,
      memo: autoItem.memo,
      targetMonth,
      scheduledDate,
      origin: "MANUAL",
      reviveCancelled: true,
      now: new Date()
    });

    if (result.kind === "ALREADY_REGISTERED") {
      throw monthAlreadyRegisteredError({
        occurrence_id: Number(result.occurrenceId),
        transaction_id: result.transactionId === null ? null : Number(result.transactionId)
      });
    }
    if (result.kind !== "CREATED") {
      // reviveCancelled=true이므로 도달하지 않는다.
      throw monthAlreadyRegisteredError({ occurrence_id: Number(result.occurrenceId) });
    }

    return {
      occurrence_id: Number(result.occurrenceId),
      auto_item_id: Number(autoItem.autoItemId),
      target_month: formatTargetMonth(targetMonth),
      scheduled_date: formatDate(scheduledDate),
      origin: "MANUAL",
      transaction_id: Number(result.transactionId),
      transaction_date: formatDate(scheduledDate)
    };
  }
}
