import { Module } from "@nestjs/common";
import { PrismaModule } from "../../database/prisma.module";
import { FixedExpenseOccurrenceService } from "./application/fixed-expense-occurrence.service";
import { FixedExpenseScheduler } from "./application/fixed-expense.scheduler";
import { FixedExpenseAutoItemValidator } from "./application/fixed-expense-auto-item.validator";
import { RegisterMonthlyFixedExpensesUseCase } from "./application/register-monthly-fixed-expenses.use-case";
import { ChangeFixedExpenseAutoItemStatusUseCase } from "./application/use-cases/change-fixed-expense-auto-item-status.use-case";
import { CreateFixedExpenseAutoItemUseCase } from "./application/use-cases/create-fixed-expense-auto-item.use-case";
import { GetFixedExpenseConversionCandidatesUseCase } from "./application/use-cases/get-fixed-expense-conversion-candidates.use-case";
import { ImportFixedExpenseAutoItemsUseCase } from "./application/use-cases/import-fixed-expense-auto-items.use-case";
import { MoveScheduledFixedExpenseDateUseCase } from "./application/use-cases/move-scheduled-fixed-expense-date.use-case";
import { RegisterFixedExpenseThisMonthUseCase } from "./application/use-cases/register-fixed-expense-this-month.use-case";
import { ListFixedExpenseAutoItemsUseCase } from "./application/use-cases/list-fixed-expense-auto-items.use-case";
import { RemoveFixedExpenseAutoItemUseCase } from "./application/use-cases/remove-fixed-expense-auto-item.use-case";
import { UpdateFixedExpenseAutoItemUseCase } from "./application/use-cases/update-fixed-expense-auto-item.use-case";
import { FixedExpenseConversionRepository } from "./infrastructure/fixed-expense-conversion.repository";
import { FixedExpenseOccurrenceRepository } from "./infrastructure/fixed-expense-occurrence.repository";
import { FixedExpenseAutoItemRepository } from "./infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseRegistrationRepository } from "./infrastructure/fixed-expense-registration.repository";
import { FixedExpenseRepository } from "./infrastructure/fixed-expense.repository";
import { FixedExpenseController } from "./presentation/fixed-expense.controller";

// 카드 고정지출 모듈(모듈정의.md 14장). 자동등록 항목 관리 API·1일 00:00 자동등록·이번 달 등록·예정 거래 날짜 이동(#462)을 두며,
// 구 방식 자동 등록(#443)은 2026년 11월분 1회 이관(릴리즈 마이그레이션) 이후 실행하지 않는다.
@Module({
  imports: [PrismaModule],
  controllers: [FixedExpenseController],
  providers: [
    FixedExpenseRepository,
    FixedExpenseScheduler,
    FixedExpenseAutoItemRepository,
    FixedExpenseOccurrenceRepository,
    FixedExpenseConversionRepository,
    FixedExpenseAutoItemValidator,
    ListFixedExpenseAutoItemsUseCase,
    CreateFixedExpenseAutoItemUseCase,
    ImportFixedExpenseAutoItemsUseCase,
    UpdateFixedExpenseAutoItemUseCase,
    ChangeFixedExpenseAutoItemStatusUseCase,
    RemoveFixedExpenseAutoItemUseCase,
    GetFixedExpenseConversionCandidatesUseCase,
    FixedExpenseRegistrationRepository,
    RegisterMonthlyFixedExpensesUseCase,
    RegisterFixedExpenseThisMonthUseCase,
    MoveScheduledFixedExpenseDateUseCase,
    FixedExpenseOccurrenceService
  ],
  exports: [FixedExpenseOccurrenceService]
})
export class FixedExpenseModule {}
