import { HttpStatus, Injectable } from "@nestjs/common";
import { AppException } from "../../../../common/exceptions/app.exception";
import {
  assertPaymentDay,
  assertAutoItemAmount,
  normalizeAutoItemMemo,
  normalizeAutoItemName,
  autoItemMissingError,
  autoItemRemovedError
} from "../../domain/fixed-expense-auto-item-policy";
import {
  FixedExpenseAutoItemRepository,
  UpdateFixedExpenseAutoItemInput
} from "../../infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseAutoItemObject, toAutoItem } from "../fixed-expense-auto-item.mapper";
import { FixedExpenseAutoItemValidator } from "../fixed-expense-auto-item.validator";

export interface UpdateFixedExpenseAutoItemCommand {
  userId: bigint;
  autoItemId: bigint;
  name?: string;
  cardId?: bigint;
  categoryId?: bigint;
  amount?: number;
  paymentDay?: number;
  /** undefined: 변경 없음, null 또는 빈 문자열: 메모 삭제 */
  memo?: string | null;
}

// 자동등록 항목 수정. 새 값은 이후 생성하는 월별 거래에만 적용하며 이미 생성된 거래·월별 기록은 바꾸지 않는다.
// 결제일 변경 이력은 두지 않는다(거래정책.md 10.2, 10.6).
@Injectable()
export class UpdateFixedExpenseAutoItemUseCase {
  constructor(
    private readonly autoItemRepository: FixedExpenseAutoItemRepository,
    private readonly validator: FixedExpenseAutoItemValidator
  ) {}

  async execute(command: UpdateFixedExpenseAutoItemCommand): Promise<FixedExpenseAutoItemObject> {
    const { userId, autoItemId } = command;
    const hasChange = [
      command.name,
      command.cardId,
      command.categoryId,
      command.amount,
      command.paymentDay,
      command.memo
    ].some((value) => value !== undefined);
    if (!hasChange) {
      throw new AppException(
        "VALIDATION_001",
        "수정할 항목을 하나 이상 입력해주세요.",
        HttpStatus.BAD_REQUEST
      );
    }

    const autoItem = await this.autoItemRepository.findById(autoItemId, userId);
    if (!autoItem) {
      throw autoItemMissingError();
    }
    if (autoItem.status === "REMOVED") {
      throw autoItemRemovedError();
    }

    const data: UpdateFixedExpenseAutoItemInput = {};
    if (command.name !== undefined) {
      data.name = normalizeAutoItemName(command.name);
    }
    if (command.amount !== undefined) {
      assertAutoItemAmount(command.amount);
      data.amount = command.amount;
    }
    if (command.paymentDay !== undefined) {
      assertPaymentDay(command.paymentDay);
      data.paymentDay = command.paymentDay;
    }
    if (command.memo !== undefined) {
      data.memo = normalizeAutoItemMemo(command.memo);
    }
    // 바뀌는 카드·카테고리만 검증한다. 기존 값이 이후 사용 안 함·숨김이 되어도 다른 항목은 수정할 수 있다.
    if (command.cardId !== undefined && command.cardId !== autoItem.cardId) {
      await this.validator.assertCardUsable(command.cardId, userId);
      data.cardId = command.cardId;
    }
    if (command.categoryId !== undefined && command.categoryId !== autoItem.categoryId) {
      await this.validator.assertCategoryUsable(command.categoryId, userId);
      data.categoryId = command.categoryId;
    }

    const updated = await this.autoItemRepository.updateNotRemoved(autoItemId, userId, data);
    if (!updated) {
      // 검증 이후 다른 요청이 자동등록 항목을 제거한 경우
      throw autoItemRemovedError();
    }
    const refreshed = await this.autoItemRepository.findById(autoItemId, userId);
    if (!refreshed) {
      throw autoItemMissingError();
    }
    return toAutoItem(refreshed);
  }
}
