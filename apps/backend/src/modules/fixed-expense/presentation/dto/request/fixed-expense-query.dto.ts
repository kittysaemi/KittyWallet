import { IsOptional, IsString } from "class-validator";

// 자동등록 항목 목록 조회 쿼리(거래API.md). 이번 달만 반환하므로 월 선택 파라미터는 없다.
// 상태 값 형식·허용 값은 UseCase(parseAutoItemStatusFilter)에서 VALIDATION_001로 검증한다.
export class FixedExpenseAutoItemListQueryDto {
  @IsOptional()
  @IsString()
  status?: string;
}
