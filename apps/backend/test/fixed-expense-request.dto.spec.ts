import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { ChangeFixedExpenseAutoItemStatusRequestDto } from "../src/modules/fixed-expense/presentation/dto/request/change-fixed-expense-auto-item-status-request.dto";
import { CreateFixedExpenseAutoItemRequestDto } from "../src/modules/fixed-expense/presentation/dto/request/create-fixed-expense-auto-item-request.dto";
import { FixedExpenseAutoItemListQueryDto } from "../src/modules/fixed-expense/presentation/dto/request/fixed-expense-query.dto";
import {
  IMPORT_MAX_ITEMS,
  ImportFixedExpenseAutoItemsRequestDto
} from "../src/modules/fixed-expense/presentation/dto/request/import-fixed-expense-auto-items-request.dto";
import { UpdateFixedExpenseAutoItemRequestDto } from "../src/modules/fixed-expense/presentation/dto/request/update-fixed-expense-auto-item-request.dto";

const properties = async (dto: object) => (await validate(dto)).map((error) => error.property);

describe("fixed-expense request DTOs", () => {
  it("자동등록 항목 추가 요청: 필수 필드와 형식을 검증한다(범위 검증은 정책에서 FIXED_002)", async () => {
    const valid = plainToInstance(CreateFixedExpenseAutoItemRequestDto, {
      name: "스트리밍",
      card_id: 2,
      category_id: 7,
      amount: 17000,
      payment_day: 20
    });
    expect(await properties(valid)).toEqual([]);

    const outOfRange = plainToInstance(CreateFixedExpenseAutoItemRequestDto, {
      name: "스트리밍",
      card_id: 2,
      category_id: 7,
      amount: 0,
      payment_day: 99
    });
    expect(await properties(outOfRange)).toEqual([]);

    const invalid = plainToInstance(CreateFixedExpenseAutoItemRequestDto, {
      name: 1,
      card_id: "x",
      amount: 1.5
    });
    expect(await properties(invalid)).toEqual(
      expect.arrayContaining(["name", "card_id", "category_id", "amount", "payment_day"])
    );
  });

  it("자동등록 항목 수정 요청: 모든 필드가 선택이고 memo는 null을 허용한다", async () => {
    expect(await properties(plainToInstance(UpdateFixedExpenseAutoItemRequestDto, {}))).toEqual([]);
    expect(
      await properties(
        plainToInstance(UpdateFixedExpenseAutoItemRequestDto, { memo: null, amount: 100 })
      )
    ).toEqual([]);
    expect(
      await properties(plainToInstance(UpdateFixedExpenseAutoItemRequestDto, { amount: "100" }))
    ).toEqual(["amount"]);
  });

  it("가져오기 요청: items는 1~상한 건, 각 항목은 source_transaction_id가 필요하다", async () => {
    const valid = plainToInstance(ImportFixedExpenseAutoItemsRequestDto, {
      items: [
        { source_transaction_id: 345, name: "구독", payment_day: 20 },
        { source_transaction_id: 346 }
      ]
    });
    expect(await properties(valid)).toEqual([]);

    expect(
      await properties(plainToInstance(ImportFixedExpenseAutoItemsRequestDto, { items: [] }))
    ).toEqual(["items"]);
    expect(
      await properties(
        plainToInstance(ImportFixedExpenseAutoItemsRequestDto, {
          items: Array.from({ length: IMPORT_MAX_ITEMS + 1 }, (_, i) => ({
            source_transaction_id: i + 1
          }))
        })
      )
    ).toEqual(["items"]);
    expect(
      await properties(
        plainToInstance(ImportFixedExpenseAutoItemsRequestDto, { items: [{ name: "구독" }] })
      )
    ).toEqual(["items"]);
  });

  it("상태 변경 요청은 ACTIVE·PAUSED만 허용한다(제거는 DELETE)", async () => {
    expect(
      await properties(
        plainToInstance(ChangeFixedExpenseAutoItemStatusRequestDto, { status: "PAUSED" })
      )
    ).toEqual([]);
    expect(
      await properties(
        plainToInstance(ChangeFixedExpenseAutoItemStatusRequestDto, { status: "REMOVED" })
      )
    ).toEqual(["status"]);
  });

  it("목록 조회 쿼리: status는 선택 문자열이다(값 검증은 UseCase)", async () => {
    expect(await properties(plainToInstance(FixedExpenseAutoItemListQueryDto, {}))).toEqual([]);
    expect(
      await properties(
        plainToInstance(FixedExpenseAutoItemListQueryDto, { status: "ACTIVE,PAUSED" })
      )
    ).toEqual([]);
    expect(
      await properties(plainToInstance(FixedExpenseAutoItemListQueryDto, { status: 1 }))
    ).toEqual(["status"]);
  });
});
