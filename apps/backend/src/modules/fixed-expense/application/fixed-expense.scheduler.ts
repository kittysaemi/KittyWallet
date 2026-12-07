import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { RegisterMonthlyFixedExpensesUseCase } from "./register-monthly-fixed-expenses.use-case";

@Injectable()
export class FixedExpenseScheduler {
  constructor(
    private readonly registerMonthlyFixedExpenses: RegisterMonthlyFixedExpensesUseCase
  ) {}

  // 매월 1일 00:00(Asia/Seoul) 1회 실행하는 단일 진입점이다(거래정책.md 10.5).
  // 구 방식(#443, 전월 거래 복사)은 2026년 11월분 1회 이관 이후 실행하지 않는다(거래정책.md 10.9).
  @Cron("0 0 1 * *", { name: "fixed-expense-auto-register", timeZone: "Asia/Seoul" })
  async handleMonthlyRegister(): Promise<void> {
    // 항목 단위로 격리되어 실패해도 예약 작업을 중단하지 않는다.
    await this.registerMonthlyFixedExpenses.execute().catch(() => undefined);
  }
}
