import { IsArray, IsInt, IsOptional, Min, ValidateIf } from "class-validator";

/** 할부 재분류(#461) 요청. allocations 배열이면 전체 교체, null이면 나눔 해제(category_id 필수). */
export class ReclassifyInstallmentRequestDto {
  // null은 나눔 해제이므로 배열 검증을 건너뛴다. 미전달은 허용하지 않는다.
  @ValidateIf((o: ReclassifyInstallmentRequestDto) => o.allocations !== null)
  @IsArray()
  allocations!: unknown[] | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  category_id?: number;

  // 직접 입력 카테고리명(#461). 나눔 해제에서 category_id 대신 보낸다.
  @IsOptional()
  category_name?: unknown;

  // 나눈 할부 표시 이름(#461). 60자 초과 등 값 검증은 서비스가 TX_011로 처리한다. null·미전달이면 표시 이름 없음.
  @IsOptional()
  split_display_name?: unknown;
}
