import { HttpStatus, Injectable } from "@nestjs/common";
import { FixedExpenseAutoItemStatus } from "@prisma/client";
import { AppException } from "../../../../common/exceptions/app.exception";
import {
  formatTargetMonth,
  resolveScheduledDate,
  toMonthStart
} from "../../domain/fixed-expense-month";
import {
  calcMonthStatus,
  isScheduledTransactionDate
} from "../../domain/fixed-expense-month-status";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseOccurrenceRepository } from "../../infrastructure/fixed-expense-occurrence.repository";
import {
  FixedExpenseAutoItemListItemObject,
  toAutoItemListItem
} from "../fixed-expense-auto-item.mapper";
import { getUserToday } from "../fixed-expense-user-today";

const AUTO_ITEM_STATUSES: FixedExpenseAutoItemStatus[] = ["ACTIVE", "PAUSED", "REMOVED"];
/** 기본 목록은 제거된 자동등록 항목을 제외한다(거래API.md 자동등록 항목 목록). */
const DEFAULT_AUTO_ITEM_STATUSES: FixedExpenseAutoItemStatus[] = ["ACTIVE", "PAUSED"];

/** 쉼표 구분 상태 필터를 해석한다. 미지정이면 `ACTIVE,PAUSED`. 알 수 없는 값은 VALIDATION_001. */
export function parseAutoItemStatusFilter(status?: string): FixedExpenseAutoItemStatus[] {
  if (status === undefined) {
    return DEFAULT_AUTO_ITEM_STATUSES;
  }
  const values = status.split(",").map((value) => value.trim());
  if (values.some((value) => !AUTO_ITEM_STATUSES.includes(value as FixedExpenseAutoItemStatus))) {
    throw new AppException(
      "VALIDATION_001",
      "상태 값이 올바르지 않습니다.",
      HttpStatus.BAD_REQUEST
    );
  }
  return Array.from(new Set(values)) as FixedExpenseAutoItemStatus[];
}

// 자동등록 항목 목록(거래API.md). 이번 달(사용자 timezone 기준 현재 월)만 반환하며 월 선택은 없다.
// 이번 달 상태는 저장하지 않고 이번 달 월별 기록과 연결 거래로 조회 시점에 계산한다(REGISTERED/NOT_REGISTERED/SCHEDULED).
@Injectable()
export class ListFixedExpenseAutoItemsUseCase {
  constructor(
    private readonly autoItemRepository: FixedExpenseAutoItemRepository,
    private readonly occurrenceRepository: FixedExpenseOccurrenceRepository
  ) {}

  async execute(
    userId: bigint,
    status?: string
  ): Promise<{ target_month: string; items: FixedExpenseAutoItemListItemObject[] }> {
    const statuses = parseAutoItemStatusFilter(status);
    const today = await getUserToday(this.autoItemRepository, userId);
    const targetMonth = toMonthStart(today);

    const autoItems = await this.autoItemRepository.findMany(userId, statuses);
    const occurrences = await this.occurrenceRepository.findByTargetMonth(
      userId,
      autoItems.map((autoItem) => autoItem.autoItemId),
      targetMonth
    );
    const occurrenceMap = new Map(
      occurrences.map((occurrence) => [String(occurrence.autoItemId), occurrence])
    );

    const items = autoItems.map((autoItem) => {
      const found = occurrenceMap.get(String(autoItem.autoItemId));
      const transaction = found?.transaction ?? null;
      const monthStatus = calcMonthStatus(
        found
          ? {
              status: found.status,
              hasLinkedTransaction: transaction !== null && !transaction.deletedYn
            }
          : null,
        autoItem.pendingMonth,
        targetMonth
      );
      // 등록됨일 때만 이번 달 기록·거래 정보를 내려준다. 취소된 기록이나 삭제된 거래는 등록 안 됨으로 본다.
      const registered =
        monthStatus === "REGISTERED" && found && transaction ? { found, transaction } : null;
      return toAutoItemListItem(autoItem, {
        month_status: monthStatus,
        scheduled_date: resolveScheduledDate(targetMonth, autoItem.paymentDay),
        occurrence: registered
          ? {
              occurrenceId: registered.found.occurrenceId,
              origin: registered.found.origin,
              transaction: registered.transaction
            }
          : null,
        is_scheduled: registered
          ? isScheduledTransactionDate(registered.transaction.transactionDate, today)
          : false
      });
    });
    return { target_month: formatTargetMonth(targetMonth), items };
  }
}
