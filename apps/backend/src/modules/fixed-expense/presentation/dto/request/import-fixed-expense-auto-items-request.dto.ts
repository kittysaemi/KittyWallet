import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested
} from "class-validator";

/** 한 번에 가져올 수 있는 최대 건수. 문서에 상한이 없어 요청 크기 보호용으로 둔 값이다(확인 필요). */
export const IMPORT_MAX_ITEMS = 100;

export class ImportFixedExpenseAutoItemObjectDto {
  @IsInt()
  @Min(1)
  source_transaction_id!: number;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsInt()
  payment_day?: number;
}

// 기존 카드 일시불에서 가져오기 요청(거래API.md). 사용자가 후보 목록에서 고른 거래만 보낸다.
export class ImportFixedExpenseAutoItemsRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(IMPORT_MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => ImportFixedExpenseAutoItemObjectDto)
  items!: ImportFixedExpenseAutoItemObjectDto[];
}
