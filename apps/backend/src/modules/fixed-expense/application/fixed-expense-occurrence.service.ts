import { Injectable } from "@nestjs/common";
import { FixedExpenseOccurrenceRepository } from "../infrastructure/fixed-expense-occurrence.repository";

// 다른 모듈(거래)이 호출하는 이 모듈의 공개 Service(모듈정의.md 14.3·15장). Repository를 직접 참조하지 않게 한다.
@Injectable()
export class FixedExpenseOccurrenceService {
  constructor(private readonly occurrenceRepository: FixedExpenseOccurrenceRepository) {}

  /**
   * 자동등록 항목에 연결된 거래를 사용자가 삭제하면 해당 월 기록을 CANCELLED로 처리한다(거래정책.md 10.4).
   * 연결 기록이 없는 일반 거래는 아무 일도 하지 않는다. 자동으로 새로 등록하지 않는다.
   */
  async cancelByDeletedTransaction(userId: bigint, transactionId: bigint): Promise<void> {
    await this.occurrenceRepository.cancelByTransactionId(userId, transactionId);
  }
}
