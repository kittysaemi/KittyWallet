import { IsInt, IsOptional, IsString, Min } from "class-validator";

// 자동등록 항목 직접 추가 요청(거래API.md). 형식 검증만 하고 이름 길이·금액·결제일 범위는
// 정책(fixed-expense-auto-item-policy)에서 FIXED_002로 검증한다.
export class CreateFixedExpenseAutoItemRequestDto {
  @IsString()
  name!: string;

  @IsInt()
  @Min(1)
  card_id!: number;

  @IsInt()
  @Min(1)
  category_id!: number;

  @IsInt()
  amount!: number;

  @IsInt()
  payment_day!: number;

  @IsOptional()
  @IsString()
  memo?: string;
}
