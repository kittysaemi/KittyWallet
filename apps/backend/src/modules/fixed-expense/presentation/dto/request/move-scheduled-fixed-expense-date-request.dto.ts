import { IsString, Matches } from "class-validator";

// 예정 거래 날짜 이동 요청(거래API.md). 실제 달력 날짜 검증은 use case에서 한다.
export class MoveScheduledFixedExpenseDateRequestDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  transaction_date!: string;
}
