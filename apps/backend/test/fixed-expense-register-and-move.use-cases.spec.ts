import { Prisma } from "@prisma/client";
import { MoveScheduledFixedExpenseDateUseCase } from "../src/modules/fixed-expense/application/use-cases/move-scheduled-fixed-expense-date.use-case";
import { RegisterFixedExpenseThisMonthUseCase } from "../src/modules/fixed-expense/application/use-cases/register-fixed-expense-this-month.use-case";
import { FixedExpenseAutoItemRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-auto-item.repository";
import { FixedExpenseOccurrenceRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-occurrence.repository";
import { FixedExpenseRegistrationRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-registration.repository";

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
  memo: "tving",
  status: "ACTIVE" as const,
  firstTargetMonth: d("2027-01-01"),
  sourceTransactionId: 345n,
  createdAt: created,
  updatedAt: created,
  removedAt: null,
  card: { cardName: "신한카드" },
  category: { categoryName: "구독" },
  ...overrides
});

const makeCard = (overrides = {}) => ({ cardId: 2n, userId, useYn: true, deletedYn: false, ...overrides });

describe("RegisterFixedExpenseThisMonthUseCase", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2027-01-10T03:00:00.000Z"));
  });
  afterEach(() => jest.useRealTimers());

  function setup(
    autoItem: ReturnType<typeof makeAutoItem> | null,
    card: ReturnType<typeof makeCard> | null,
    result: unknown = { kind: "CREATED", occurrenceId: 50n, transactionId: 900n }
  ) {
    const autoItemRepository = {
      findById: jest.fn().mockResolvedValue(autoItem),
      findCard: jest.fn().mockResolvedValue(card),
      getUserTimezoneSetting: jest.fn().mockResolvedValue(null)
    } as unknown as jest.Mocked<FixedExpenseAutoItemRepository>;
    const registrationRepository = {
      registerMonth: jest.fn().mockResolvedValue(result)
    } as unknown as jest.Mocked<FixedExpenseRegistrationRepository>;
    return {
      useCase: new RegisterFixedExpenseThisMonthUseCase(autoItemRepository, registrationRepository),
      registrationRepository
    };
  }

  it("이번 달 거래를 원래 결제일(누른 날 아님)로 등록하고 origin MANUAL로 기록한다", async () => {
    const { useCase, registrationRepository } = setup(makeAutoItem(), makeCard());

    const result = await useCase.execute(userId, 10n);

    expect(registrationRepository.registerMonth).toHaveBeenCalledWith(
      expect.objectContaining({
        autoItemId: 10n,
        userId,
        cardId: 2n,
        categoryId: 7n,
        memo: "tving",
        targetMonth: d("2027-01-01"),
        scheduledDate: d("2027-01-20"),
        origin: "MANUAL",
        reviveCancelled: true
      })
    );
    expect(result).toEqual({
      occurrence_id: 50,
      auto_item_id: 10,
      target_month: "2027-01",
      scheduled_date: "2027-01-20",
      origin: "MANUAL",
      transaction_id: 900,
      transaction_date: "2027-01-20"
    });
  });

  it("결제일이 그 달에 없으면 말일로 보정한다", async () => {
    jest.setSystemTime(new Date("2027-02-05T03:00:00.000Z"));
    const { useCase, registrationRepository } = setup(makeAutoItem({ paymentDay: 31 }), makeCard());

    const result = await useCase.execute(userId, 10n);

    expect(registrationRepository.registerMonth).toHaveBeenCalledWith(
      expect.objectContaining({ scheduledDate: d("2027-02-28") })
    );
    expect(result.transaction_date).toBe("2027-02-28");
  });

  it("없는 자동등록 항목은 FIXED_001이다", async () => {
    const { useCase } = setup(null, makeCard());
    await expect(useCase.execute(userId, 10n)).rejects.toMatchObject({ code: "FIXED_001" });
  });

  it.each(["PAUSED", "REMOVED"] as const)("%s 자동등록 항목은 FIXED_006으로 거부하고 거래를 만들지 않는다", async (status) => {
    const { useCase, registrationRepository } = setup(makeAutoItem({ status }), makeCard());
    await expect(useCase.execute(userId, 10n)).rejects.toMatchObject({ code: "FIXED_006" });
    expect(registrationRepository.registerMonth).not.toHaveBeenCalled();
  });

  it.each([{ deletedYn: true }, { useYn: false }])("삭제·사용 안 함 카드(%j)는 FIXED_002이다", async (cardOverride) => {
    const { useCase, registrationRepository } = setup(makeAutoItem(), makeCard(cardOverride));
    await expect(useCase.execute(userId, 10n)).rejects.toMatchObject({ code: "FIXED_002" });
    expect(registrationRepository.registerMonth).not.toHaveBeenCalled();
  });

  it("만든 달(pending_month가 이번 달)의 항목은 새 거래를 만들지 않고 FIXED_005이다", async () => {
    const { useCase, registrationRepository } = setup(
      makeAutoItem({ pendingMonth: d("2027-01-01") }),
      makeCard()
    );

    await expect(useCase.execute(userId, 10n)).rejects.toMatchObject({ code: "FIXED_005" });
    expect(registrationRepository.registerMonth).not.toHaveBeenCalled();
  });

  it("지난 달에 가져온 항목은 이번 달에 등록할 수 있다", async () => {
    const { useCase, registrationRepository } = setup(
      makeAutoItem({ pendingMonth: d("2026-12-01") }),
      makeCard()
    );

    await useCase.execute(userId, 10n);

    expect(registrationRepository.registerMonth).toHaveBeenCalledTimes(1);
  });

  it("일시중지한 가져온 달 항목의 등록 요청은 FIXED_006이다(상태 검증이 먼저)", async () => {
    const { useCase, registrationRepository } = setup(
      makeAutoItem({ status: "PAUSED", pendingMonth: d("2027-01-01") }),
      makeCard()
    );

    await expect(useCase.execute(userId, 10n)).rejects.toMatchObject({ code: "FIXED_006" });
    expect(registrationRepository.registerMonth).not.toHaveBeenCalled();
  });

  it("이번 달 거래가 이미 있으면 새 거래 없이 FIXED_005와 기존 기록 ID를 돌려준다", async () => {
    const { useCase } = setup(makeAutoItem(), makeCard(), {
      kind: "ALREADY_REGISTERED",
      occurrenceId: 50n,
      transactionId: 900n
    });

    await expect(useCase.execute(userId, 10n)).rejects.toMatchObject({
      code: "FIXED_005",
      statusCode: 409,
      details: { occurrence_id: 50, transaction_id: 900 }
    });
  });
});

describe("MoveScheduledFixedExpenseDateUseCase", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2027-01-05T03:00:00.000Z"));
  });
  afterEach(() => jest.useRealTimers());

  const makeOccurrence = (overrides: Record<string, unknown> = {}) => ({
    occurrenceId: 50n,
    autoItemId: 10n,
    userId,
    targetMonth: d("2027-01-01"),
    scheduledDate: d("2027-01-20"),
    status: "REGISTERED" as const,
    transactionId: 900n,
    origin: "SCHEDULER" as const,
    createdAt: created,
    updatedAt: created,
    transaction: {
      transactionId: 900n,
      transactionDate: d("2027-01-20"),
      deletedYn: false,
      autoRegisteredYn: true
    },
    ...overrides
  });

  function setup(occurrence: ReturnType<typeof makeOccurrence> | null, updated = true) {
    const autoItemRepository = {
      getUserTimezoneSetting: jest.fn().mockResolvedValue(null)
    } as unknown as jest.Mocked<FixedExpenseAutoItemRepository>;
    const occurrenceRepository = {
      findOwned: jest.fn().mockResolvedValue(occurrence)
    } as unknown as jest.Mocked<FixedExpenseOccurrenceRepository>;
    const registrationRepository = {
      updateTransactionDate: jest.fn().mockResolvedValue(updated)
    } as unknown as jest.Mocked<FixedExpenseRegistrationRepository>;
    return {
      useCase: new MoveScheduledFixedExpenseDateUseCase(
        autoItemRepository,
        occurrenceRepository,
        registrationRepository
      ),
      registrationRepository
    };
  }

  it("예정 거래의 거래일만 옮기고 대상 월은 유지한다(1월 20일 → 2월 3일)", async () => {
    const { useCase, registrationRepository } = setup(makeOccurrence());

    const result = await useCase.execute({
      userId,
      occurrenceId: 50n,
      transactionDate: "2027-02-03"
    });

    expect(registrationRepository.updateTransactionDate).toHaveBeenCalledWith(900n, userId, d("2027-02-03"));
    expect(result).toEqual({
      occurrence_id: 50,
      transaction_id: 900,
      transaction_date: "2027-02-03",
      target_month: "2027-01",
      is_scheduled: true
    });
  });

  it("오늘 이전으로 옮기면 is_scheduled=false이다", async () => {
    const { useCase } = setup(makeOccurrence());
    const result = await useCase.execute({ userId, occurrenceId: 50n, transactionDate: "2027-01-04" });
    expect(result.is_scheduled).toBe(false);
  });

  it("다른 사용자 기록이거나 없으면 FIXED_001이다", async () => {
    const { useCase, registrationRepository } = setup(null);
    await expect(
      useCase.execute({ userId, occurrenceId: 50n, transactionDate: "2027-02-03" })
    ).rejects.toMatchObject({ code: "FIXED_001" });
    expect(registrationRepository.updateTransactionDate).not.toHaveBeenCalled();
  });

  it("이미 거래일이 도래한(예정이 아닌) 거래는 FIXED_008이다", async () => {
    jest.setSystemTime(new Date("2027-01-21T03:00:00.000Z"));
    const { useCase } = setup(makeOccurrence());
    await expect(
      useCase.execute({ userId, occurrenceId: 50n, transactionDate: "2027-02-03" })
    ).rejects.toMatchObject({ code: "FIXED_008" });
  });

  it("CANCELLED 기록은 FIXED_008이다", async () => {
    const { useCase } = setup(makeOccurrence({ status: "CANCELLED" }));
    await expect(
      useCase.execute({ userId, occurrenceId: 50n, transactionDate: "2027-02-03" })
    ).rejects.toMatchObject({ code: "FIXED_008" });
  });

  it("삭제된 거래는 TX_005이다", async () => {
    const { useCase } = setup(
      makeOccurrence({
        transaction: {
          transactionId: 900n,
          transactionDate: d("2027-01-20"),
          deletedYn: true,
          autoRegisteredYn: true
        }
      })
    );
    await expect(
      useCase.execute({ userId, occurrenceId: 50n, transactionDate: "2027-02-03" })
    ).rejects.toMatchObject({ code: "TX_005" });
  });

  it.each(["2027-02-30", "2027-13-01", "abcd"])("달력에 없는 날짜 %s는 VALIDATION_001이다", async (value) => {
    const { useCase } = setup(makeOccurrence());
    await expect(
      useCase.execute({ userId, occurrenceId: 50n, transactionDate: value })
    ).rejects.toMatchObject({ code: "VALIDATION_001" });
  });
});
