import { Injectable } from "@nestjs/common";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";
import {
  autoItemMissingError,
  autoItemRemovedError
} from "../../domain/fixed-expense-auto-item-policy";
import { FixedExpenseAutoItemObject, toAutoItem } from "../fixed-expense-auto-item.mapper";

export interface ChangeFixedExpenseAutoItemStatusCommand {
  userId: bigint;
  autoItemId: bigint;
  status: "ACTIVE" | "PAUSED";
}

// 일시중지·재개. 일시중지는 목록에 남기고 재개할 수 있으며 이미 생성된 거래는 보존한다(거래정책.md 10.2).
// 제거된 자동등록 항목은 재개할 수 없다(FIXED_009).
@Injectable()
export class ChangeFixedExpenseAutoItemStatusUseCase {
  constructor(private readonly autoItemRepository: FixedExpenseAutoItemRepository) {}

  async execute(
    command: ChangeFixedExpenseAutoItemStatusCommand
  ): Promise<FixedExpenseAutoItemObject> {
    const { userId, autoItemId, status } = command;
    const autoItem = await this.autoItemRepository.findById(autoItemId, userId);
    if (!autoItem) {
      throw autoItemMissingError();
    }
    if (autoItem.status === "REMOVED") {
      throw autoItemRemovedError();
    }
    if (autoItem.status === status) {
      return toAutoItem(autoItem);
    }

    const updated = await this.autoItemRepository.updateNotRemoved(autoItemId, userId, { status });
    if (!updated) {
      throw autoItemRemovedError();
    }
    const refreshed = await this.autoItemRepository.findById(autoItemId, userId);
    if (!refreshed) {
      throw autoItemMissingError();
    }
    return toAutoItem(refreshed);
  }
}
