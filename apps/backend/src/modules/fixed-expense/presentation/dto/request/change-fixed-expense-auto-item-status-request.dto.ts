import { IsIn } from "class-validator";

// 일시중지·재개 요청(거래API.md). 제거는 DELETE를 사용한다.
export class ChangeFixedExpenseAutoItemStatusRequestDto {
  @IsIn(["ACTIVE", "PAUSED"])
  status!: "ACTIVE" | "PAUSED";
}
