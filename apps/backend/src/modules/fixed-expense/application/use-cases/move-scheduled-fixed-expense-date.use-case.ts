import { HttpStatus, Injectable } from "@nestjs/common";
import { AppException } from "../../../../common/exceptions/app.exception";
import {
  autoItemMissingError,
  dateNotMovableError
} from "../../domain/fixed-expense-auto-item-policy";
import { formatDate, formatTargetMonth } from "../../domain/fixed-expense-month";
import { isScheduledTransactionDate } from "../../domain/fixed-expense-month-status";
import { FixedExpenseAutoItemRepository } from "../../infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseOccurrenceRepository } from "../../infrastructure/fixed-expense-occurrence.repository";
import { FixedExpenseRegistrationRepository } from "../../infrastructure/fixed-expense-registration.repository";
import { getUserToday } from "../fixed-expense-user-today";

export interface MoveScheduledFixedExpenseDateResult {
  occurrence_id: number;
  transaction_id: number;
  transaction_date: string;
  target_month: string;
  is_scheduled: boolean;
}

/** "YYYY-MM-DD"가 실제 달력 날짜인지 확인해 UTC 자정 Date로 바꾼다. */
export function parseCalendarDate(value: string): Date {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || formatDate(parsed) !== value) {
    throw new AppException("VALIDATION_001", "날짜 형식이 올바르지 않습니다.", HttpStatus.BAD_REQUEST);
  }
  return parsed;
}

// 예정 거래 날짜 이동(거래API.md, 거래정책.md 10.6). 연결 거래의 거래일만 바꾸며
// 자동등록 항목의 결제일과 월별 기록의 대상 월·예정 결제일은 바꾸지 않는다. 미래 날짜로도 옮길 수 있다.
@Injectable()
export class MoveScheduledFixedExpenseDateUseCase {
  constructor(
    private readonly autoItemRepository: FixedExpenseAutoItemRepository,
    private readonly occurrenceRepository: FixedExpenseOccurrenceRepository,
    private readonly registrationRepository: FixedExpenseRegistrationRepository
  ) {}

  async execute(input: {
    userId: bigint;
    occurrenceId: bigint;
    transactionDate: string;
  }): Promise<MoveScheduledFixedExpenseDateResult> {
    const newDate = parseCalendarDate(input.transactionDate);

    const occurrence = await this.occurrenceRepository.findOwned(input.occurrenceId, input.userId);
    if (!occurrence) {
      throw autoItemMissingError();
    }
    const transaction = occurrence.transaction;
    if (occurrence.status !== "REGISTERED" || !transaction) {
      throw dateNotMovableError();
    }
    if (transaction.deletedYn) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }
    const today = await getUserToday(this.autoItemRepository, input.userId);
    // 예정 거래(거래일이 오늘 이후)만 옮길 수 있다.
    if (!isScheduledTransactionDate(transaction.transactionDate, today)) {
      throw dateNotMovableError();
    }

    const updated = await this.registrationRepository.updateTransactionDate(
      transaction.transactionId,
      input.userId,
      newDate
    );
    if (!updated) {
      throw new AppException("TX_005", "거래 내역을 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }

    return {
      occurrence_id: Number(occurrence.occurrenceId),
      transaction_id: Number(transaction.transactionId),
      transaction_date: formatDate(newDate),
      target_month: formatTargetMonth(occurrence.targetMonth),
      is_scheduled: isScheduledTransactionDate(newDate, today)
    };
  }
}
