import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, ValidateIf } from "class-validator";
import { SUPPORTED_TIMEZONES } from "../../../../settings/domain/settings-policy";

export class UpdateTransactionRequestDto {
  @IsOptional()
  @IsIn(["ACCOUNT", "CARD"])
  wallet_type?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  wallet_id?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  category_id?: number;

  // 직접 입력 카테고리명(#461). category_id 대신 보낸다. 값 검증(1~15자)은 서비스가 처리한다.
  @IsOptional()
  category_name?: unknown;

  @IsOptional()
  @IsIn(["INCOME", "EXPENSE"])
  transaction_type?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  amount?: number;

  @IsOptional()
  @ValidateIf((o: UpdateTransactionRequestDto) => o.memo !== null)
  @IsString()
  @MaxLength(200)
  memo?: string | null;

  @IsOptional()
  @IsDateString()
  transaction_date?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  interest?: number;

  @IsOptional()
  @IsBoolean()
  next_month_cash_yn?: boolean;

  @IsOptional()
  @IsBoolean()
  fixed_expense_yn?: boolean;

  @IsOptional()
  @IsIn(SUPPORTED_TIMEZONES)
  timezone?: string;

  // 나눠 등록 항목 전체 교체(#461, 온라인 전용). null이면 나눔 해제(category_id 함께 전달). 미전달이면 기존 항목 유지.
  @IsOptional()
  @IsArray()
  allocations?: unknown[] | null;

  // 나눈 결제 표시 이름(#461). allocations 배열과 함께 보낼 때만 반영하고, 없이 보내면 무시한다.
  @IsOptional()
  split_display_name?: unknown;
}
