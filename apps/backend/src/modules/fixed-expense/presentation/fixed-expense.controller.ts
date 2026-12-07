import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { CurrentUser, JwtPayload } from "../../../common/decorators/current-user.decorator";
import { autoItemMissingError } from "../domain/fixed-expense-auto-item-policy";
import { ChangeFixedExpenseAutoItemStatusUseCase } from "../application/use-cases/change-fixed-expense-auto-item-status.use-case";
import { CreateFixedExpenseAutoItemUseCase } from "../application/use-cases/create-fixed-expense-auto-item.use-case";
import { GetFixedExpenseConversionCandidatesUseCase } from "../application/use-cases/get-fixed-expense-conversion-candidates.use-case";
import { ImportFixedExpenseAutoItemsUseCase } from "../application/use-cases/import-fixed-expense-auto-items.use-case";
import { MoveScheduledFixedExpenseDateUseCase } from "../application/use-cases/move-scheduled-fixed-expense-date.use-case";
import { RegisterFixedExpenseThisMonthUseCase } from "../application/use-cases/register-fixed-expense-this-month.use-case";
import { ListFixedExpenseAutoItemsUseCase } from "../application/use-cases/list-fixed-expense-auto-items.use-case";
import { RemoveFixedExpenseAutoItemUseCase } from "../application/use-cases/remove-fixed-expense-auto-item.use-case";
import { UpdateFixedExpenseAutoItemUseCase } from "../application/use-cases/update-fixed-expense-auto-item.use-case";
import { ChangeFixedExpenseAutoItemStatusRequestDto } from "./dto/request/change-fixed-expense-auto-item-status-request.dto";
import { CreateFixedExpenseAutoItemRequestDto } from "./dto/request/create-fixed-expense-auto-item-request.dto";
import { FixedExpenseAutoItemListQueryDto } from "./dto/request/fixed-expense-query.dto";
import { ImportFixedExpenseAutoItemsRequestDto } from "./dto/request/import-fixed-expense-auto-items-request.dto";
import { MoveScheduledFixedExpenseDateRequestDto } from "./dto/request/move-scheduled-fixed-expense-date-request.dto";
import { UpdateFixedExpenseAutoItemRequestDto } from "./dto/request/update-fixed-expense-auto-item-request.dto";

function parseAutoItemId(id: string): bigint {
  if (!/^[1-9]\d*$/.test(id)) {
    throw autoItemMissingError();
  }
  return BigInt(id);
}

// 카드 고정지출 관리 API(거래API.md 카드 고정지출 관리 API, #462). 쓰기는 온라인 전용이다.
// 매월 1일 00:00 자동등록 작업은 HTTP로 노출하지 않는다(FixedExpenseScheduler).
@Controller("fixed-expenses")
export class FixedExpenseController {
  constructor(
    private readonly listAutoItems: ListFixedExpenseAutoItemsUseCase,
    private readonly createAutoItem: CreateFixedExpenseAutoItemUseCase,
    private readonly importAutoItems: ImportFixedExpenseAutoItemsUseCase,
    private readonly updateAutoItem: UpdateFixedExpenseAutoItemUseCase,
    private readonly changeAutoItemStatus: ChangeFixedExpenseAutoItemStatusUseCase,
    private readonly removeAutoItem: RemoveFixedExpenseAutoItemUseCase,
    private readonly getConversionCandidates: GetFixedExpenseConversionCandidatesUseCase,
    private readonly registerThisMonth: RegisterFixedExpenseThisMonthUseCase,
    private readonly moveScheduledDate: MoveScheduledFixedExpenseDateUseCase
  ) {}

  @Get("auto-items")
  getAutoItems(@CurrentUser() user: JwtPayload, @Query() query: FixedExpenseAutoItemListQueryDto) {
    return this.listAutoItems.execute(BigInt(user.sub), query.status);
  }

  @Post("auto-items")
  createFixedExpenseAutoItem(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateFixedExpenseAutoItemRequestDto
  ) {
    return this.createAutoItem.execute({
      userId: BigInt(user.sub),
      name: dto.name,
      cardId: BigInt(dto.card_id),
      categoryId: BigInt(dto.category_id),
      amount: dto.amount,
      paymentDay: dto.payment_day,
      memo: dto.memo
    });
  }

  @Post("auto-items/import")
  importFixedExpenseAutoItems(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ImportFixedExpenseAutoItemsRequestDto
  ) {
    return this.importAutoItems.execute({
      userId: BigInt(user.sub),
      items: dto.items.map((item) => ({
        sourceTransactionId: BigInt(item.source_transaction_id),
        name: item.name,
        paymentDay: item.payment_day
      }))
    });
  }

  @Put("auto-items/:auto_item_id")
  updateFixedExpenseAutoItem(
    @CurrentUser() user: JwtPayload,
    @Param("auto_item_id") autoItemId: string,
    @Body() dto: UpdateFixedExpenseAutoItemRequestDto
  ) {
    return this.updateAutoItem.execute({
      userId: BigInt(user.sub),
      autoItemId: parseAutoItemId(autoItemId),
      name: dto.name,
      cardId: dto.card_id === undefined ? undefined : BigInt(dto.card_id),
      categoryId: dto.category_id === undefined ? undefined : BigInt(dto.category_id),
      amount: dto.amount,
      paymentDay: dto.payment_day,
      memo: dto.memo
    });
  }

  @Patch("auto-items/:auto_item_id/status")
  changeFixedExpenseAutoItemStatus(
    @CurrentUser() user: JwtPayload,
    @Param("auto_item_id") autoItemId: string,
    @Body() dto: ChangeFixedExpenseAutoItemStatusRequestDto
  ) {
    return this.changeAutoItemStatus.execute({
      userId: BigInt(user.sub),
      autoItemId: parseAutoItemId(autoItemId),
      status: dto.status
    });
  }

  @Delete("auto-items/:auto_item_id")
  removeFixedExpenseAutoItem(
    @CurrentUser() user: JwtPayload,
    @Param("auto_item_id") autoItemId: string
  ) {
    return this.removeAutoItem.execute(BigInt(user.sub), parseAutoItemId(autoItemId));
  }

  @Post("auto-items/:auto_item_id/register")
  registerFixedExpenseThisMonth(
    @CurrentUser() user: JwtPayload,
    @Param("auto_item_id") autoItemId: string
  ) {
    return this.registerThisMonth.execute(BigInt(user.sub), parseAutoItemId(autoItemId));
  }

  @Patch("occurrences/:occurrence_id/date")
  moveFixedExpenseScheduledDate(
    @CurrentUser() user: JwtPayload,
    @Param("occurrence_id") occurrenceId: string,
    @Body() dto: MoveScheduledFixedExpenseDateRequestDto
  ) {
    return this.moveScheduledDate.execute({
      userId: BigInt(user.sub),
      occurrenceId: parseAutoItemId(occurrenceId),
      transactionDate: dto.transaction_date
    });
  }

  @Get("conversion-candidates")
  getCandidates(@CurrentUser() user: JwtPayload) {
    return this.getConversionCandidates.execute(BigInt(user.sub));
  }
}
