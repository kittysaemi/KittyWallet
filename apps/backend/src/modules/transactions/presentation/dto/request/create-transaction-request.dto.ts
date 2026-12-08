import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested
} from "class-validator";
import { Type } from "class-transformer";
import { SUPPORTED_TIMEZONES } from "../../../../settings/domain/settings-policy";

class InstallmentDto {
  @IsInt()
  @Min(2)
  installment_months!: number;
}

export class CreateTransactionRequestDto {
  @IsIn(["ACCOUNT", "CARD"])
  wallet_type!: "ACCOUNT" | "CARD";

  @IsInt()
  @Min(1)
  wallet_id!: number;

  // 나눠 등록(allocations, #461)을 보내면 category_id는 선택이며 무시한다(서버가 대표 카테고리를 정한다).
  @ValidateIf(
    (o: CreateTransactionRequestDto) =>
      o.allocations === undefined && (o.category_name === undefined || o.category_id !== undefined)
  )
  @IsInt()
  @Min(1)
  category_id?: number;

  // 직접 입력 카테고리명(#461). category_id 대신 보낸다. 값 검증(1~15자)은 서비스가 처리한다.
  @IsOptional()
  category_name?: unknown;

  @IsIn(["INCOME", "EXPENSE"])
  transaction_type!: "INCOME" | "EXPENSE";

  @IsInt()
  @Min(1)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  memo?: string;

  @IsDateString()
  transaction_date!: string;

  @IsOptional()
  @IsIn(SUPPORTED_TIMEZONES)
  timezone?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => InstallmentDto)
  installment?: InstallmentDto;

  @IsOptional()
  @IsBoolean()
  next_month_cash_yn?: boolean;

  @IsOptional()
  @IsBoolean()
  fixed_expense_yn?: boolean;

  // 나눠 등록 항목(#461, 온라인 전용). 항목 값(금액·품목명 60자·카테고리)은 서비스가 TX_011로 검증한다.
  @IsOptional()
  @IsArray()
  allocations?: unknown[];

  // 나눈 결제 표시 이름(#461). allocations와 함께 전달하며 값 검증(60자)은 서비스가 TX_011로 처리한다.
  @IsOptional()
  split_display_name?: unknown;
}
