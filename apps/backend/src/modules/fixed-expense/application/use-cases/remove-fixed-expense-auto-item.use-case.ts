import { Injectable } from "@nestjs/common";
import {
  autoItemMissingError,
  autoItemRemovedError
} from "../../domain/fixed-expense-auto-item-policy";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";

// 목록에서 제거. 자동등록 항목을 REMOVED로 바꿔 기본 목록에서 제외하고 이후 자동등록을 종료한다.
// 자동등록 항목 행·월별 기록·이미 생성된 거래는 물리 삭제하지 않고 보존한다(거래정책.md 10.2).
@Injectable()
export class RemoveFixedExpenseAutoItemUseCase {
  constructor(private readonly autoItemRepository: FixedExpenseAutoItemRepository) {}

  async execute(
    userId: bigint,
    autoItemId: bigint
  ): Promise<{ auto_item_id: number; status: "REMOVED" }> {
    const autoItem = await this.autoItemRepository.findById(autoItemId, userId);
    if (!autoItem) {
      throw autoItemMissingError();
    }
    if (autoItem.status === "REMOVED") {
      throw autoItemRemovedError();
    }
    const updated = await this.autoItemRepository.updateNotRemoved(autoItemId, userId, {
      status: "REMOVED",
      removedAt: new Date()
    });
    if (!updated) {
      throw autoItemRemovedError();
    }
    return { auto_item_id: Number(autoItemId), status: "REMOVED" };
  }
}
