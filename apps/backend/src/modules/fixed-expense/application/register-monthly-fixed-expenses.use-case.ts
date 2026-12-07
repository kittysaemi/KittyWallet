import { Injectable, Logger } from "@nestjs/common";
import { getTodayInTimezone } from "../../../common/utils/date.util";
import { resolveScheduledDate, toMonthStart } from "../domain/fixed-expense-month";
import { FixedExpenseRegistrationRepository } from "../infrastructure/fixed-expense-registration.repository";
import { FixedExpenseRepository } from "../infrastructure/fixed-expense.repository";

export interface RegisterMonthlyFixedExpensesResult {
  created: number;
  skipped: number;
  failed: number;
}

// 매월 1일 00:00(Asia/Seoul) 자동등록(거래정책.md 10.3·10.8, 모듈정의.md 14.2~14.3). 예약 작업 단일 진입점이다.
// 일시중지가 아닌 자동등록 항목의 이번 달 거래를 항목 단위로 등록하며, 한 항목이 실패해도 나머지는 계속 등록한다.
// 놓친 달의 복구와 자동 재시도는 하지 않는다. 실패한 항목은 목록에서 "등록 안 됨"으로만 보인다.
@Injectable()
export class RegisterMonthlyFixedExpensesUseCase {
  private readonly logger = new Logger("FixedExpenseMonthlyRegister");

  constructor(
    private readonly registrationRepository: FixedExpenseRegistrationRepository,
    private readonly fixedExpenseRepository: FixedExpenseRepository
  ) {}

  /** today: 실행일("YYYY-MM-DD", Asia/Seoul). 미지정 시 오늘. */
  async execute(today: string = getTodayInTimezone()): Promise<RegisterMonthlyFixedExpensesResult> {
    const targetMonth = toMonthStart(today);
    this.logger.log(`start: run_date=${today}`);

    // 사용 설정(fixed_expense_auto_enabled)을 끈 계정은 자동 등록하지 않는다(거래정책.md 10.3).
    const userIds = await this.fixedExpenseRepository.findAllEnabledUserIds();
    const targets = await this.registrationRepository.findActiveTargets(userIds, targetMonth);

    let created = 0;
    let skipped = 0;
    let failed = 0;
    for (const target of targets) {
      // 삭제되었거나 사용 안 함인 카드의 자동등록 항목은 오류로 보지 않고 건너뛴다.
      if (target.card.deletedYn || !target.card.useYn) {
        skipped += 1;
        continue;
      }
      try {
        const result = await this.registrationRepository.registerMonth({
          autoItemId: target.autoItemId,
          userId: target.userId,
          cardId: target.cardId,
          categoryId: target.categoryId,
          amount: target.amount,
          memo: target.memo,
          targetMonth,
          scheduledDate: resolveScheduledDate(targetMonth, target.paymentDay),
          origin: "SCHEDULER",
          reviveCancelled: false,
          now: new Date()
        });
        if (result.kind === "CREATED") {
          created += 1;
        } else {
          skipped += 1;
        }
      } catch (error) {
        // 항목 단위 격리: 실패는 자동등록 항목 식별자와 함께 로그만 남기고 다음 항목을 계속 처리한다.
        failed += 1;
        this.logger.error(
          `failed: run_date=${today} auto_item_id=${target.autoItemId}`,
          error instanceof Error ? error.stack : String(error)
        );
      }
    }

    this.logger.log(`done: created=${created} skipped=${skipped} failed=${failed}`);
    return { created, skipped, failed };
  }
}
