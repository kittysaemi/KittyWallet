import { HttpStatus, Injectable } from "@nestjs/common";
import { AppException } from "../../../common/exceptions/app.exception";
import { autoItemInvalidError } from "../domain/fixed-expense-auto-item-policy";
import {
  CategoryWithUserSetting,
  FixedExpenseAutoItemRepository
} from "../infrastructure/fixed-expense-auto-item.repository";

// 자동등록 항목이 참조하는 카드·카테고리가 사용 가능한지 검증한다(거래정책.md 10.2·10.3, 오류코드정의.md H0002).
// - 존재하지 않는(또는 다른 사용자의) 카드·카테고리는 공통 코드(CARD_002, CATEGORY_002)로 돌려준다.
// - 삭제·사용 안 함 카드, 숨김 카테고리는 자동등록 항목 값 오류(FIXED_002)다.
@Injectable()
export class FixedExpenseAutoItemValidator {
  constructor(private readonly autoItemRepository: FixedExpenseAutoItemRepository) {}

  async assertCardUsable(cardId: bigint, userId: bigint): Promise<void> {
    const card = await this.autoItemRepository.findCard(cardId, userId);
    if (!card) {
      throw new AppException("CARD_002", "카드를 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }
    if (card.deletedYn || !card.useYn) {
      throw autoItemInvalidError();
    }
  }

  /** 사용 가능한 카테고리를 돌려준다(가져오기의 기본 이름 계산에 쓴다). */
  async assertCategoryUsable(categoryId: bigint, userId: bigint): Promise<CategoryWithUserSetting> {
    const category = await this.autoItemRepository.findCategory(categoryId, userId);
    if (!category) {
      throw new AppException("CATEGORY_002", "카테고리를 찾을 수 없습니다.", HttpStatus.NOT_FOUND);
    }
    // 기본 카테고리는 사용자별 숨김 설정을, 사용자 카테고리는 자체 show 값을 따른다.
    const userSetting = category.categoryUserSettings[0];
    const show = category.isDefault ? (userSetting?.show ?? category.show) : category.show;
    if (!show) {
      throw autoItemInvalidError();
    }
    return category;
  }
}
