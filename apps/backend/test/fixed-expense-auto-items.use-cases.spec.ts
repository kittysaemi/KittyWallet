import { Prisma } from "@prisma/client";
import type { AppException } from "../src/common/exceptions/app.exception";
import { FixedExpenseAutoItemValidator } from "../src/modules/fixed-expense/application/fixed-expense-auto-item.validator";
import { ChangeFixedExpenseAutoItemStatusUseCase } from "../src/modules/fixed-expense/application/use-cases/change-fixed-expense-auto-item-status.use-case";
import { CreateFixedExpenseAutoItemUseCase } from "../src/modules/fixed-expense/application/use-cases/create-fixed-expense-auto-item.use-case";
import { ImportFixedExpenseAutoItemsUseCase } from "../src/modules/fixed-expense/application/use-cases/import-fixed-expense-auto-items.use-case";
import {
  ListFixedExpenseAutoItemsUseCase,
  parseAutoItemStatusFilter
} from "../src/modules/fixed-expense/application/use-cases/list-fixed-expense-auto-items.use-case";
import { RemoveFixedExpenseAutoItemUseCase } from "../src/modules/fixed-expense/application/use-cases/remove-fixed-expense-auto-item.use-case";
import { UpdateFixedExpenseAutoItemUseCase } from "../src/modules/fixed-expense/application/use-cases/update-fixed-expense-auto-item.use-case";
import { FixedExpenseConversionRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-conversion.repository";
import { FixedExpenseAutoItemRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseOccurrenceRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-occurrence.repository";

const userId = 1n;
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const created = new Date("2026-12-20T03:00:00.000Z");

const makeAutoItem = (overrides: Record<string, unknown> = {}) => ({
  autoItemId: 10n,
  userId,
  cardId: 2n,
  categoryId: 7n,
  name: "스트리밍 구독",
  amount: new Prisma.Decimal(17000),
  paymentDay: 20,
  memo: null,
  status: "ACTIVE" as const,
  firstTargetMonth: d("2027-01-01"),
  sourceTransactionId: 345n,
  pendingMonth: null as Date | null,
  createdAt: created,
  updatedAt: created,
  removedAt: null,
  card: { cardName: "신한카드" },
  category: { categoryName: "구독" },
  ...overrides
});

const makeCard = (overrides = {}) => ({
  cardId: 2n,
  userId,
  iconId: 1n,
  cardName: "신한카드",
  useYn: true,
  deletedYn: false,
  createdAt: created,
  updatedAt: created,
  ...overrides
});

const makeCategory = (overrides = {}) => ({
  categoryId: 7n,
  userId: null,
  iconId: 1n,
  categoryName: "구독",
  show: true,
  isDefault: true,
  createdAt: created,
  updatedAt: created,
  categoryUserSettings: [] as { show: boolean }[],
  ...overrides
});

const makeSource = (overrides = {}) => ({
  transactionId: 345n,
  userId,
  categoryId: 7n,
  walletId: 2n,
  transactionType: "EXPENSE" as const,
  walletType: "CARD" as const,
  amount: new Prisma.Decimal(17000),
  transactionDate: d("2026-12-20"),
  memo: "tving" as string | null,
  installmentId: null,
  deletedYn: false,
  autoRegisteredYn: false,
  fixedExpenseOccurrence: null as { occurrenceId: bigint } | null,
  ...overrides
});

async function errorCodeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as AppException).code;
  }
  return "NO_ERROR";
}

describe("fixed-expense auto item use cases", () => {
  const autoItemRepository = {
    getUserTimezoneSetting: jest.fn(),
    findMany: jest.fn(),
    findById: jest.fn(),
    createMany: jest.fn(),
    updateNotRemoved: jest.fn(),
    findImportedSourceTransactionIds: jest.fn(),
    findCard: jest.fn(),
    findCategory: jest.fn()
  } as unknown as jest.Mocked<FixedExpenseAutoItemRepository>;
  const conversionRepository = {
    findSourceTransactions: jest.fn()
  } as unknown as jest.Mocked<FixedExpenseConversionRepository>;
  const occurrenceRepository = {
    findByTargetMonth: jest.fn()
  } as unknown as jest.Mocked<FixedExpenseOccurrenceRepository>;
  const validator = new FixedExpenseAutoItemValidator(autoItemRepository);

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers().setSystemTime(new Date("2026-12-20T03:00:00.000Z"));
    autoItemRepository.getUserTimezoneSetting.mockResolvedValue(null);
    autoItemRepository.findCard.mockResolvedValue(makeCard() as any);
    autoItemRepository.findCategory.mockResolvedValue(makeCategory() as any);
    autoItemRepository.findImportedSourceTransactionIds.mockResolvedValue(new Set());
    autoItemRepository.createMany.mockImplementation(
      async (inputs) =>
        inputs.map((input, index) =>
          makeAutoItem({
            autoItemId: BigInt(100 + index),
            cardId: input.cardId,
            categoryId: input.categoryId,
            name: input.name,
            amount: new Prisma.Decimal(input.amount),
            paymentDay: input.paymentDay,
            memo: input.memo,
            firstTargetMonth: input.firstTargetMonth,
            sourceTransactionId: input.sourceTransactionId ?? null
          })
        ) as any
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("ListFixedExpenseAutoItemsUseCase", () => {
    const useCase = () =>
      new ListFixedExpenseAutoItemsUseCase(autoItemRepository, occurrenceRepository);

    const makeOccurrence = (overrides: Record<string, unknown> = {}) => ({
      occurrenceId: 50n,
      autoItemId: 10n,
      userId,
      targetMonth: d("2026-12-01"),
      scheduledDate: d("2026-12-20"),
      status: "REGISTERED" as const,
      transactionId: 700n,
      origin: "SCHEDULER" as const,
      createdAt: created,
      updatedAt: created,
      transaction: {
        transactionId: 700n,
        transactionDate: d("2026-12-20"),
        deletedYn: false,
        autoRegisteredYn: true
      },
      ...overrides
    });

    beforeEach(() => {
      occurrenceRepository.findByTargetMonth.mockResolvedValue([]);
    });

    it("기본 목록은 제거된 자동등록 항목을 제외하고 이번 달만 조회하며 등록 안 됨 기본값을 돌려준다", async () => {
      autoItemRepository.findMany.mockResolvedValue([makeAutoItem() as any]);

      const result = await useCase().execute(userId);

      expect(autoItemRepository.findMany).toHaveBeenCalledWith(userId, ["ACTIVE", "PAUSED"]);
      expect(occurrenceRepository.findByTargetMonth).toHaveBeenCalledWith(
        userId,
        [10n],
        d("2026-12-01")
      );
      expect(result).toEqual({
        target_month: "2026-12",
        items: [
          {
            auto_item_id: 10,
            name: "스트리밍 구독",
            card_id: 2,
            card_name: "신한카드",
            category_id: 7,
            category_name: "구독",
            amount: 17000,
            payment_day: 20,
            memo: null,
            status: "ACTIVE",
            first_target_month: "2027-01",
            source_transaction_id: 345,
            pending_month: null,
            created_at: "2026-12-20T03:00:00.000Z",
            updated_at: "2026-12-20T03:00:00.000Z",
            month_status: "NOT_REGISTERED",
            scheduled_date: "2026-12-20",
            occurrence_id: null,
            origin: null,
            transaction_id: null,
            transaction_date: null,
            auto_registered_yn: false,
            is_scheduled: false
          }
        ]
      });
    });

    it("이번 달 기록이 REGISTERED이고 거래가 있으면 등록됨이며 기록·거래 정보를 내려준다", async () => {
      autoItemRepository.findMany.mockResolvedValue([makeAutoItem() as any]);
      occurrenceRepository.findByTargetMonth.mockResolvedValue([makeOccurrence() as any]);

      const [item] = (await useCase().execute(userId)).items;

      expect(item).toMatchObject({
        month_status: "REGISTERED",
        occurrence_id: 50,
        origin: "SCHEDULER",
        transaction_id: 700,
        transaction_date: "2026-12-20",
        auto_registered_yn: true,
        is_scheduled: false
      });
    });

    it("연결 거래의 거래일이 오늘 이후이면 예정 거래이고, 다른 달로 옮겨도 등록됨을 유지한다", async () => {
      autoItemRepository.findMany.mockResolvedValue([makeAutoItem() as any]);
      occurrenceRepository.findByTargetMonth.mockResolvedValue([
        makeOccurrence({
          origin: "MANUAL",
          transaction: {
            transactionId: 700n,
            transactionDate: d("2027-01-05"),
            deletedYn: false,
            autoRegisteredYn: true
          }
        }) as any
      ]);

      const [item] = (await useCase().execute(userId)).items;

      expect(item).toMatchObject({
        month_status: "REGISTERED",
        origin: "MANUAL",
        transaction_date: "2027-01-05",
        is_scheduled: true
      });
    });

    it("취소된 기록, 삭제된 거래, 거래가 끊긴 기록은 모두 등록 안 됨이다", async () => {
      autoItemRepository.findMany.mockResolvedValue([makeAutoItem() as any]);

      for (const occurrence of [
        makeOccurrence({ status: "CANCELLED" }),
        makeOccurrence({
          transaction: {
            transactionId: 700n,
            transactionDate: d("2026-12-20"),
            deletedYn: true,
            autoRegisteredYn: true
          }
        }),
        makeOccurrence({ transactionId: null, transaction: null })
      ]) {
        occurrenceRepository.findByTargetMonth.mockResolvedValue([occurrence as any]);
        const [item] = (await useCase().execute(userId)).items;
        expect(item).toMatchObject({
          month_status: "NOT_REGISTERED",
          occurrence_id: null,
          origin: null,
          transaction_id: null,
          is_scheduled: false
        });
      }
    });

    it("일시중지 자동등록 항목도 목록에 남고 예정 결제일은 그 달에 없는 일자를 말일로 보정한다", async () => {
      jest.setSystemTime(new Date("2027-02-10T03:00:00.000Z"));
      autoItemRepository.findMany.mockResolvedValue([
        makeAutoItem({ status: "PAUSED", paymentDay: 31 }) as any
      ]);

      const result = await useCase().execute(userId);

      expect(result.target_month).toBe("2027-02");
      expect(result.items[0]).toMatchObject({
        status: "PAUSED",
        month_status: "NOT_REGISTERED",
        scheduled_date: "2027-02-28"
      });
    });

    it("이번 달은 사용자 timezone 기준 현재 월이다", async () => {
      // UTC 2026-12-31 20:00은 Asia/Seoul 기준 2027-01-01 05:00이다.
      jest.setSystemTime(new Date("2026-12-31T20:00:00.000Z"));
      autoItemRepository.findMany.mockResolvedValue([makeAutoItem() as any]);

      const result = await useCase().execute(userId);

      expect(result.target_month).toBe("2027-01");
      expect(occurrenceRepository.findByTargetMonth).toHaveBeenCalledWith(
        userId,
        [10n],
        d("2027-01-01")
      );
    });

    it("가져온 달(pending_month가 이번 달)이고 이번 달 기록이 없으면 등록 예정(SCHEDULED)이다", async () => {
      autoItemRepository.findMany.mockResolvedValue([
        makeAutoItem({ pendingMonth: d("2026-12-01") }) as any
      ]);

      const [item] = (await useCase().execute(userId)).items;

      expect(item).toMatchObject({
        month_status: "SCHEDULED",
        pending_month: "2026-12",
        occurrence_id: null,
        transaction_id: null,
        auto_registered_yn: false,
        is_scheduled: false
      });
    });

    it("이번 달 상태 3값: 기록 REGISTERED면 등록됨이 우선, 가져온 달이 아니면 등록 안 됨, 가져온 달이면 등록 예정이다", async () => {
      autoItemRepository.findMany.mockResolvedValue([
        makeAutoItem({ autoItemId: 10n, pendingMonth: d("2026-12-01") }) as any, // 가져온 달 + 기록 있음 → 등록됨
        makeAutoItem({ autoItemId: 11n, pendingMonth: d("2026-12-01") }) as any, // 가져온 달 + 기록 없음 → 등록 예정
        makeAutoItem({ autoItemId: 12n, pendingMonth: d("2026-11-01") }) as any, // 지난 달에 만듦 → 등록 안 됨
        makeAutoItem({ autoItemId: 13n, pendingMonth: null }) as any // 대상 월 없음 → 등록 안 됨
      ]);
      occurrenceRepository.findByTargetMonth.mockResolvedValue([makeOccurrence() as any]);

      const items = (await useCase().execute(userId)).items;

      expect(items.map((item) => [item.auto_item_id, item.month_status, item.pending_month])).toEqual([
        [10, "REGISTERED", "2026-12"],
        [11, "SCHEDULED", "2026-12"],
        [12, "NOT_REGISTERED", "2026-11"],
        [13, "NOT_REGISTERED", null]
      ]);
    });

    it("가져온 달은 조회 시점에 다시 판단한다(달이 바뀌면 등록 예정이 등록 안 됨이 된다)", async () => {
      jest.setSystemTime(new Date("2026-12-31T20:00:00.000Z")); // Asia/Seoul 2027-01-01
      autoItemRepository.findMany.mockResolvedValue([
        makeAutoItem({ pendingMonth: d("2026-12-01") }) as any
      ]);

      const [item] = (await useCase().execute(userId)).items;

      expect(item.month_status).toBe("NOT_REGISTERED");
      expect(item.pending_month).toBe("2026-12");
    });

    it("일시중지 상태의 가져온 달 항목도 등록 예정으로 계산한다(서버는 일시중지를 막지 않는다)", async () => {
      autoItemRepository.findMany.mockResolvedValue([
        makeAutoItem({ status: "PAUSED", pendingMonth: d("2026-12-01") }) as any
      ]);

      const [item] = (await useCase().execute(userId)).items;

      expect(item).toMatchObject({ status: "PAUSED", month_status: "SCHEDULED" });
    });

    it("REMOVED는 명시해야 조회하고 알 수 없는 값은 VALIDATION_001이다", async () => {
      autoItemRepository.findMany.mockResolvedValue([]);
      await useCase().execute(userId, "REMOVED");
      expect(autoItemRepository.findMany).toHaveBeenCalledWith(userId, ["REMOVED"]);

      expect(parseAutoItemStatusFilter("ACTIVE, PAUSED,ACTIVE")).toEqual(["ACTIVE", "PAUSED"]);
      expect(() => parseAutoItemStatusFilter("ACTIVE,UNKNOWN")).toThrow();
      expect(await errorCodeOf(useCase().execute(userId, ""))).toBe("VALIDATION_001");
    });
  });

  describe("CreateFixedExpenseAutoItemUseCase", () => {
    const useCase = () => new CreateFixedExpenseAutoItemUseCase(autoItemRepository, validator);
    const command = {
      userId,
      name: " 스트리밍 구독 ",
      cardId: 2n,
      categoryId: 7n,
      amount: 17000,
      paymentDay: 20,
      memo: "월 구독"
    };

    it("ACTIVE 자동등록 항목을 만들고 첫 대상 월은 2027년 1월이다", async () => {
      const result = await useCase().execute(command);

      expect(autoItemRepository.createMany).toHaveBeenCalledWith([
        {
          userId,
          cardId: 2n,
          categoryId: 7n,
          name: "스트리밍 구독",
          amount: 17000,
          paymentDay: 20,
          memo: "월 구독",
          firstTargetMonth: d("2027-01-01"),
          pendingMonth: d("2026-12-01")
        }
      ]);
      expect(result.status).toBe("ACTIVE");
      expect(result.first_target_month).toBe("2027-01");
    });

    it("2027년 1월 이후에 만들면 첫 대상 월은 생성 다음 달이다", async () => {
      jest.setSystemTime(new Date("2027-03-15T03:00:00.000Z"));

      const result = await useCase().execute(command);

      expect(result.first_target_month).toBe("2027-04");
    });

    it("값 오류는 FIXED_002이고 아무것도 저장하지 않는다", async () => {
      expect(await errorCodeOf(useCase().execute({ ...command, amount: 0 }))).toBe("FIXED_002");
      expect(await errorCodeOf(useCase().execute({ ...command, amount: -100 }))).toBe("FIXED_002");
      expect(await errorCodeOf(useCase().execute({ ...command, paymentDay: 0 }))).toBe("FIXED_002");
      expect(await errorCodeOf(useCase().execute({ ...command, paymentDay: 32 }))).toBe(
        "FIXED_002"
      );
      expect(await errorCodeOf(useCase().execute({ ...command, name: "  " }))).toBe("FIXED_002");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it("없는 카드는 CARD_002, 없는 카테고리는 CATEGORY_002다", async () => {
      autoItemRepository.findCard.mockResolvedValue(null);
      expect(await errorCodeOf(useCase().execute(command))).toBe("CARD_002");

      autoItemRepository.findCard.mockResolvedValue(makeCard() as any);
      autoItemRepository.findCategory.mockResolvedValue(null);
      expect(await errorCodeOf(useCase().execute(command))).toBe("CATEGORY_002");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it("삭제·사용 안 함 카드와 숨김 카테고리는 FIXED_002다", async () => {
      autoItemRepository.findCard.mockResolvedValue(makeCard({ deletedYn: true }) as any);
      expect(await errorCodeOf(useCase().execute(command))).toBe("FIXED_002");

      autoItemRepository.findCard.mockResolvedValue(makeCard({ useYn: false }) as any);
      expect(await errorCodeOf(useCase().execute(command))).toBe("FIXED_002");

      autoItemRepository.findCard.mockResolvedValue(makeCard() as any);
      autoItemRepository.findCategory.mockResolvedValue(
        makeCategory({ categoryUserSettings: [{ show: false }] }) as any
      );
      expect(await errorCodeOf(useCase().execute(command))).toBe("FIXED_002");

      autoItemRepository.findCategory.mockResolvedValue(
        makeCategory({ isDefault: false, userId, show: false }) as any
      );
      expect(await errorCodeOf(useCase().execute(command))).toBe("FIXED_002");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });
  });

  describe("ImportFixedExpenseAutoItemsUseCase", () => {
    const useCase = () =>
      new ImportFixedExpenseAutoItemsUseCase(autoItemRepository, conversionRepository, validator);

    it("선택한 거래의 카드·카테고리·금액·메모·일자로 자동등록 항목을 만들고 원본을 참조만 한다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([makeSource() as any]);

      const result = await useCase().execute({
        userId,
        items: [{ sourceTransactionId: 345n }]
      });

      expect(autoItemRepository.createMany).toHaveBeenCalledWith([
        {
          userId,
          cardId: 2n,
          categoryId: 7n,
          name: "tving",
          amount: 17000,
          paymentDay: 20,
          memo: "tving",
          firstTargetMonth: d("2027-01-01"),
          sourceTransactionId: 345n,
          pendingMonth: d("2026-12-01")
        }
      ]);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].source_transaction_id).toBe(345);
    });

    it("만든 달(사용자 timezone 기준 이번 달 1일)을 기록하고 응답에 pending_month를 담는다", async () => {
      jest.setSystemTime(new Date("2026-12-31T20:00:00.000Z")); // Asia/Seoul 2027-01-01
      conversionRepository.findSourceTransactions.mockResolvedValue([
        makeSource({ transactionDate: d("2027-01-05") }) as any
      ]);
      autoItemRepository.createMany.mockImplementation(async (inputs) =>
        inputs.map((input) => makeAutoItem({ pendingMonth: input.pendingMonth ?? null }) as any)
      );

      const result = await useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] });

      expect(autoItemRepository.createMany.mock.calls[0][0][0].pendingMonth).toEqual(d("2027-01-01"));
      expect(result.items[0].pending_month).toBe("2027-01");
    });

    it("이름·결제일을 지정하면 그 값을 쓰고, 이름이 없고 메모도 없으면 카테고리명을 쓴다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([
        makeSource() as any,
        makeSource({ transactionId: 346n, memo: null, transactionDate: d("2026-12-31") }) as any
      ]);

      await useCase().execute({
        userId,
        items: [
          { sourceTransactionId: 345n, name: " 넷플릭스 ", paymentDay: 5 },
          { sourceTransactionId: 346n }
        ]
      });

      const inputs = autoItemRepository.createMany.mock.calls[0][0];
      expect(inputs[0]).toMatchObject({ name: "넷플릭스", paymentDay: 5 });
      expect(inputs[1]).toMatchObject({ name: "구독", paymentDay: 31, memo: null });
    });

    it("가져오기는 자동등록 항목 생성만 수행한다(원본 거래는 읽기만 하고 거래·월별 기록을 만들지 않는다)", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([makeSource() as any]);

      await useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] });

      // 쓰기 경로는 자동등록 항목 repository의 createMany 한 번뿐이다. 거래·월별 기록 생성 메서드는 PR1 repository에 없다.
      expect(autoItemRepository.createMany).toHaveBeenCalledTimes(1);
      expect(Object.keys(conversionRepository)).not.toEqual(expect.arrayContaining(["create"]));
    });

    it("없는 거래는 TX_005이고 전체를 만들지 않는다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([makeSource() as any]);

      const code = await errorCodeOf(
        useCase().execute({
          userId,
          items: [{ sourceTransactionId: 345n }, { sourceTransactionId: 999n }]
        })
      );

      expect(code).toBe("TX_005");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it.each([
      ["삭제된 거래", { deletedYn: true }],
      ["계좌 거래", { walletType: "ACCOUNT" }],
      ["수입 거래", { transactionType: "INCOME" }],
      ["할부 거래", { installmentId: 5n }],
      ["시스템이 자동 등록한 거래", { autoRegisteredYn: true }],
      ["월별 기록에 연결된 거래", { fixedExpenseOccurrence: { occurrenceId: 50n } }]
    ])("%s는 FIXED_003이다", async (_name, override) => {
      conversionRepository.findSourceTransactions.mockResolvedValue([makeSource(override) as any]);

      expect(
        await errorCodeOf(useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] }))
      ).toBe("FIXED_003");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it("이번 달 거래가 아니면 FIXED_003이다(지난 달·다음 달 거래)", async () => {
      for (const transactionDate of [d("2026-11-30"), d("2027-01-01")]) {
        conversionRepository.findSourceTransactions.mockResolvedValue([
          makeSource({ transactionDate }) as any
        ]);
        expect(
          await errorCodeOf(useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] }))
        ).toBe("FIXED_003");
      }
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it("이번 달의 첫날과 말일 거래는 가져올 수 있다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([
        makeSource({ transactionDate: d("2026-12-01") }) as any,
        makeSource({ transactionId: 346n, transactionDate: d("2026-12-31") }) as any
      ]);

      const result = await useCase().execute({
        userId,
        items: [{ sourceTransactionId: 345n }, { sourceTransactionId: 346n }]
      });

      expect(result.items).toHaveLength(2);
    });

    it("나눠 등록된 거래는 FIXED_004다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([
        makeSource({ categorySplitYn: true }) as any
      ]);

      expect(
        await errorCodeOf(useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] }))
      ).toBe("FIXED_004");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it("이미 자동등록 항목으로 가져온 거래의 중복 가져오기는 FIXED_003이다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([makeSource() as any]);
      autoItemRepository.findImportedSourceTransactionIds.mockResolvedValue(new Set(["345"]));

      expect(
        await errorCodeOf(useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] }))
      ).toBe("FIXED_003");
    });

    it("삭제된 카드의 거래와 잘못된 결제일은 FIXED_002이고, 한 건이라도 오류이면 전체를 만들지 않는다", async () => {
      conversionRepository.findSourceTransactions.mockResolvedValue([
        makeSource() as any,
        makeSource({ transactionId: 346n }) as any
      ]);

      expect(
        await errorCodeOf(
          useCase().execute({
            userId,
            items: [{ sourceTransactionId: 345n }, { sourceTransactionId: 346n, paymentDay: 40 }]
          })
        )
      ).toBe("FIXED_002");

      autoItemRepository.findCard.mockResolvedValue(makeCard({ deletedYn: true }) as any);
      expect(
        await errorCodeOf(useCase().execute({ userId, items: [{ sourceTransactionId: 345n }] }))
      ).toBe("FIXED_002");
      expect(autoItemRepository.createMany).not.toHaveBeenCalled();
    });

    it("비어 있거나 같은 거래가 중복된 요청은 VALIDATION_001이다", async () => {
      expect(await errorCodeOf(useCase().execute({ userId, items: [] }))).toBe("VALIDATION_001");
      expect(
        await errorCodeOf(
          useCase().execute({
            userId,
            items: [{ sourceTransactionId: 345n }, { sourceTransactionId: 345n }]
          })
        )
      ).toBe("VALIDATION_001");
    });
  });

  describe("UpdateFixedExpenseAutoItemUseCase", () => {
    const useCase = () => new UpdateFixedExpenseAutoItemUseCase(autoItemRepository, validator);

    beforeEach(() => {
      autoItemRepository.findById.mockResolvedValue(makeAutoItem() as any);
      autoItemRepository.updateNotRemoved.mockResolvedValue(true);
    });

    it("바뀐 필드만 수정한다(결제일 변경 이력·월별 기록 변경 없음)", async () => {
      autoItemRepository.findById
        .mockResolvedValueOnce(makeAutoItem() as any)
        .mockResolvedValueOnce(makeAutoItem({ paymentDay: 25, name: "새 이름" }) as any);

      const result = await useCase().execute({
        userId,
        autoItemId: 10n,
        name: " 새 이름 ",
        paymentDay: 25
      });

      expect(autoItemRepository.updateNotRemoved).toHaveBeenCalledWith(10n, userId, {
        name: "새 이름",
        paymentDay: 25
      });
      expect(result.payment_day).toBe(25);
      expect(result.name).toBe("새 이름");
    });

    it("memo에 null을 주면 메모를 지운다", async () => {
      await useCase().execute({ userId, autoItemId: 10n, memo: null });
      expect(autoItemRepository.updateNotRemoved).toHaveBeenCalledWith(10n, userId, { memo: null });
    });

    it("카드·카테고리는 바뀔 때만 사용 가능 여부를 검증한다", async () => {
      autoItemRepository.findCard.mockResolvedValue(makeCard({ deletedYn: true }) as any);

      // 같은 카드면 기존 카드가 사용 불가여도 다른 필드는 수정할 수 있다.
      await useCase().execute({ userId, autoItemId: 10n, cardId: 2n, amount: 20000 });
      expect(autoItemRepository.findCard).not.toHaveBeenCalled();
      expect(autoItemRepository.updateNotRemoved).toHaveBeenCalledWith(10n, userId, {
        amount: 20000
      });

      // 다른 카드로 바꾸는데 사용 불가이면 FIXED_002
      expect(await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, cardId: 3n }))).toBe(
        "FIXED_002"
      );
    });

    it("수정 항목이 없으면 VALIDATION_001, 없는 자동등록 항목은 FIXED_001, 제거된 자동등록 항목은 FIXED_009다", async () => {
      expect(await errorCodeOf(useCase().execute({ userId, autoItemId: 10n }))).toBe(
        "VALIDATION_001"
      );

      autoItemRepository.findById.mockResolvedValue(null);
      expect(await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, amount: 100 }))).toBe(
        "FIXED_001"
      );

      autoItemRepository.findById.mockResolvedValue(makeAutoItem({ status: "REMOVED" }) as any);
      expect(await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, amount: 100 }))).toBe(
        "FIXED_009"
      );
      expect(autoItemRepository.updateNotRemoved).not.toHaveBeenCalled();
    });

    it("검증 이후 동시에 제거되어 갱신 대상이 없으면 FIXED_009다", async () => {
      autoItemRepository.updateNotRemoved.mockResolvedValue(false);
      expect(await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, amount: 100 }))).toBe(
        "FIXED_009"
      );
    });

    it("값 오류는 FIXED_002다", async () => {
      expect(await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, amount: 0 }))).toBe(
        "FIXED_002"
      );
      expect(
        await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, paymentDay: 32 }))
      ).toBe("FIXED_002");
    });
  });

  describe("ChangeFixedExpenseAutoItemStatusUseCase", () => {
    const useCase = () => new ChangeFixedExpenseAutoItemStatusUseCase(autoItemRepository);

    it("일시중지하고 재개한다", async () => {
      autoItemRepository.findById
        .mockResolvedValueOnce(makeAutoItem() as any)
        .mockResolvedValueOnce(makeAutoItem({ status: "PAUSED" }) as any);
      autoItemRepository.updateNotRemoved.mockResolvedValue(true);

      const paused = await useCase().execute({ userId, autoItemId: 10n, status: "PAUSED" });
      expect(autoItemRepository.updateNotRemoved).toHaveBeenCalledWith(10n, userId, {
        status: "PAUSED"
      });
      expect(paused.status).toBe("PAUSED");

      autoItemRepository.findById
        .mockResolvedValueOnce(makeAutoItem({ status: "PAUSED" }) as any)
        .mockResolvedValueOnce(makeAutoItem() as any);
      const resumed = await useCase().execute({ userId, autoItemId: 10n, status: "ACTIVE" });
      expect(resumed.status).toBe("ACTIVE");
    });

    it("이미 같은 상태이면 갱신하지 않는다", async () => {
      autoItemRepository.findById.mockResolvedValue(makeAutoItem() as any);
      await useCase().execute({ userId, autoItemId: 10n, status: "ACTIVE" });
      expect(autoItemRepository.updateNotRemoved).not.toHaveBeenCalled();
    });

    it("제거된 자동등록 항목의 재개·중지는 FIXED_009, 없는 자동등록 항목은 FIXED_001이다", async () => {
      autoItemRepository.findById.mockResolvedValue(makeAutoItem({ status: "REMOVED" }) as any);
      expect(
        await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, status: "ACTIVE" }))
      ).toBe("FIXED_009");
      expect(
        await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, status: "PAUSED" }))
      ).toBe("FIXED_009");

      autoItemRepository.findById.mockResolvedValue(null);
      expect(
        await errorCodeOf(useCase().execute({ userId, autoItemId: 10n, status: "ACTIVE" }))
      ).toBe("FIXED_001");
      expect(autoItemRepository.updateNotRemoved).not.toHaveBeenCalled();
    });
  });

  describe("RemoveFixedExpenseAutoItemUseCase", () => {
    const useCase = () => new RemoveFixedExpenseAutoItemUseCase(autoItemRepository);

    it("자동등록 항목을 REMOVED로 바꾸고 제거 일시를 기록하며 물리 삭제하지 않는다", async () => {
      autoItemRepository.findById.mockResolvedValue(makeAutoItem() as any);
      autoItemRepository.updateNotRemoved.mockResolvedValue(true);

      const result = await useCase().execute(userId, 10n);

      expect(autoItemRepository.updateNotRemoved).toHaveBeenCalledWith(10n, userId, {
        status: "REMOVED",
        removedAt: new Date("2026-12-20T03:00:00.000Z")
      });
      expect(result).toEqual({ auto_item_id: 10, status: "REMOVED" });
    });

    it("이미 제거된 자동등록 항목은 FIXED_009, 없는 자동등록 항목은 FIXED_001이다", async () => {
      autoItemRepository.findById.mockResolvedValue(makeAutoItem({ status: "REMOVED" }) as any);
      expect(await errorCodeOf(useCase().execute(userId, 10n))).toBe("FIXED_009");

      autoItemRepository.findById.mockResolvedValue(null);
      expect(await errorCodeOf(useCase().execute(userId, 10n))).toBe("FIXED_001");
      expect(autoItemRepository.updateNotRemoved).not.toHaveBeenCalled();
    });
  });
});
