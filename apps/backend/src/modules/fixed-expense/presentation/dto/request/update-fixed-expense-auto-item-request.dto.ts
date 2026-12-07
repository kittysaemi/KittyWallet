import { IsInt, IsOptional, IsString, Min } from "class-validator";

// 자동등록 항목 수정 요청(거래API.md): 부분 수정이며 하나 이상 필요하다(UseCase에서 검증).
// memo에 null 또는 빈 문자열을 보내면 메모를 지운다.
export class UpdateFixedExpenseAutoItemRequestDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  card_id?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  category_id?: number;

  @IsOptional()
  @IsInt()
  amount?: number;

  @IsOptional()
  @IsInt()
  payment_day?: number;

  @IsOptional()
  @IsString()
  memo?: string | null;
}
