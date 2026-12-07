import { Prisma } from "@prisma/client";
import { GetFixedExpenseConversionCandidatesUseCase } from "../src/modules/fixed-expense/application/use-cases/get-fixed-expense-conversion-candidates.use-case";
import { FixedExpenseConversionRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-conversion.repository";
import { FixedExpenseAutoItemRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-auto-item.repository";

const userId = 1n;
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("GetFixedExpenseConversionCandidatesUseCase", () => {
  const conversionRepository = {
    findCandidates: jest.fn(),
    findCardsByIds: jest.fn()
  } as unknown as jest.Mocked<FixedExpenseConversionRepository>;
  const autoItemRepository = {
    getUserTimezoneSetting: jest.fn()
  } as unknown as jest.Mocked<FixedExpenseAutoItemRepository>;
  const useCase = new GetFixedExpenseConversionCandidatesUseCase(
    conversionRepository,
    autoItemRepository
  );

  const makeCandidate = (overrides: Record<string, unknown> = {}) => ({
    transactionId: 345n,
    userId,
    categoryId: 7n,
    walletId: 2n,
    amount: new Prisma.Decimal(17000),
    transactionDate: d("2026-12-20"),
    memo: "tving",
    categorySplitYn: false,
    category: { categoryName: "구독" },
    ...overrides
  });

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers().setSystemTime(new Date("2026-12-20T03:00:00.000Z"));
    autoItemRepository.getUserTimezoneSetting.mockResolvedValue(null);
    conversionRepository.findCardsByIds.mockResolvedValue([
      { cardId: 2n, cardName: "신한카드" } as any
    ]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("후보 필드를 거래API 정의대로 돌려준다", async () => {
    conversionRepository.findCandidates.mockResolvedValue([
      makeCandidate() as any,
      makeCandidate({ transactionId: 344n, transactionDate: d("2026-12-05") }) as any
    ]);

    const result = await useCase.execute(userId);

    expect(conversionRepository.findCandidates).toHaveBeenCalledWith(
      userId,
      d("2026-12-01"),
      d("2026-12-31")
    );
    expect(conversionRepository.findCardsByIds).toHaveBeenCalledWith(userId, [2n]);
    expect(result.items).toEqual([
      {
        source_transaction_id: 345,
        card_id: 2,
        card_name: "신한카드",
        category_id: 7,
        category_name: "구독",
        amount: 17000,
        memo: "tving",
        transaction_date: "2026-12-20",
        category_split_yn: false
      },
      expect.objectContaining({ source_transaction_id: 344 })
    ]);
  });

  it("이번 달 범위는 사용자 timezone 기준 현재 월이다", async () => {
    // UTC 2026-12-31 20:00은 Asia/Seoul 기준 2027-01-01 05:00이다.
    jest.setSystemTime(new Date("2026-12-31T20:00:00.000Z"));
    conversionRepository.findCandidates.mockResolvedValue([]);

    await useCase.execute(userId);

    expect(conversionRepository.findCandidates).toHaveBeenCalledWith(
      userId,
      d("2027-01-01"),
      d("2027-01-31")
    );
  });

  it("후보가 없으면 빈 목록이다(읽기 전용 조회)", async () => {
    conversionRepository.findCandidates.mockResolvedValue([]);

    expect(await useCase.execute(userId)).toEqual({ items: [] });
  });
});

describe("FixedExpenseConversionRepository.findCandidates", () => {
  it("나눠 등록·자동 등록·월별 기록 연결·이미 가져온 거래를 제외하고 fixed_expense_yn은 조건으로 쓰지 않는다", async () => {
    const prisma = { transaction: { findMany: jest.fn().mockResolvedValue([]) } };
    const repository = new FixedExpenseConversionRepository(prisma as never);

    await repository.findCandidates(userId, d("2026-12-01"), d("2026-12-31"));

    const { where } = prisma.transaction.findMany.mock.calls[0][0];
    expect(where).toEqual({
      userId,
      transactionDate: { gte: d("2026-12-01"), lte: d("2026-12-31") },
      deletedYn: false,
      walletType: "CARD",
      transactionType: "EXPENSE",
      installmentId: null,
      categorySplitYn: false,
      autoRegisteredYn: false,
      fixedExpenseOccurrence: { is: null },
      fixedExpenseAutoItemsAsSource: { none: { status: { not: "REMOVED" } } }
    });
    expect(where).not.toHaveProperty("fixedExpenseYn");
  });
});
