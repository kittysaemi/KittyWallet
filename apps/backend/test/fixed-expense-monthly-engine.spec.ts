import { Prisma } from "@prisma/client";
import { RegisterMonthlyFixedExpensesUseCase } from "../src/modules/fixed-expense/application/register-monthly-fixed-expenses.use-case";
import { FixedExpenseOccurrenceService } from "../src/modules/fixed-expense/application/fixed-expense-occurrence.service";
import { FixedExpenseOccurrenceRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-occurrence.repository";
import { FixedExpenseRegistrationRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-registration.repository";
import { FixedExpenseRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense.repository";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const target = (id: number, overrides: Record<string, unknown> = {}) => ({
  autoItemId: BigInt(id),
  userId: 7n,
  cardId: 2n,
  categoryId: 3n,
  name: `항목${id}`,
  amount: new Prisma.Decimal(10000),
  paymentDay: 20,
  memo: null,
  status: "ACTIVE" as const,
  firstTargetMonth: d("2027-01-01"),
  sourceTransactionId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  removedAt: null,
  card: { deletedYn: false, useYn: true },
  ...overrides
});

describe("RegisterMonthlyFixedExpensesUseCase (1일 00:00 자동등록)", () => {
  function setup(targets: ReturnType<typeof target>[], registerMonth: jest.Mock) {
    const registrationRepository = {
      findActiveTargets: jest.fn().mockResolvedValue(targets),
      registerMonth
    } as unknown as jest.Mocked<FixedExpenseRegistrationRepository>;
    const fixedExpenseRepository = {
      findAllEnabledUserIds: jest.fn().mockResolvedValue([7n])
    } as unknown as jest.Mocked<FixedExpenseRepository>;
    const useCase = new RegisterMonthlyFixedExpensesUseCase(
      registrationRepository,
      fixedExpenseRepository
    );
    jest.spyOn(useCase["logger"], "log").mockImplementation(() => undefined);
    jest.spyOn(useCase["logger"], "error").mockImplementation(() => undefined);
    return { useCase, registrationRepository, fixedExpenseRepository };
  }

  it("활성 자동등록 항목의 이번 달 거래를 결제일로 등록한다(origin SCHEDULER, 취소된 달은 되살리지 않음)", async () => {
    const registerMonth = jest.fn().mockResolvedValue({ kind: "CREATED", occurrenceId: 1n, transactionId: 2n });
    const { useCase, registrationRepository } = setup([target(1), target(2, { paymentDay: 31 })], registerMonth);

    const result = await useCase.execute("2027-02-01");

    expect(registrationRepository.findActiveTargets).toHaveBeenCalledWith([7n], d("2027-02-01"));
    expect(result).toEqual({ created: 2, skipped: 0, failed: 0 });
    expect(registerMonth).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        autoItemId: 1n,
        targetMonth: d("2027-02-01"),
        scheduledDate: d("2027-02-20"),
        origin: "SCHEDULER",
        reviveCancelled: false
      })
    );
    expect(registerMonth).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ scheduledDate: d("2027-02-28") })
    );
  });

  it("가져온 항목(pending_month 있음)도 다음 달 1일 00:00 자동등록의 정상 대상이다", async () => {
    const registerMonth = jest.fn().mockResolvedValue({ kind: "CREATED", occurrenceId: 1n, transactionId: 2n });
    const { useCase } = setup(
      [target(1, { pendingMonth: d("2026-12-01"), sourceTransactionId: 345n })],
      registerMonth
    );

    const result = await useCase.execute("2027-01-01");

    expect(result).toEqual({ created: 1, skipped: 0, failed: 0 });
    expect(registerMonth).toHaveBeenCalledWith(
      expect.objectContaining({ autoItemId: 1n, targetMonth: d("2027-01-01"), origin: "SCHEDULER" })
    );
  });

  it("한 항목이 실패해도 나머지는 계속 등록하고 실패는 건수로만 센다(항목 단위 격리)", async () => {
    const registerMonth = jest
      .fn()
      .mockResolvedValueOnce({ kind: "CREATED", occurrenceId: 1n, transactionId: 2n })
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce({ kind: "CREATED", occurrenceId: 3n, transactionId: 4n });
    const { useCase } = setup([target(1), target(2), target(3)], registerMonth);

    const result = await useCase.execute("2027-01-01");

    expect(result).toEqual({ created: 2, skipped: 0, failed: 1 });
    expect(registerMonth).toHaveBeenCalledTimes(3);
  });

  it("삭제·사용 안 함 카드와 이미 등록·취소된 달은 건너뛴다", async () => {
    const registerMonth = jest
      .fn()
      .mockResolvedValueOnce({ kind: "ALREADY_REGISTERED", occurrenceId: 1n, transactionId: 2n })
      .mockResolvedValueOnce({ kind: "SKIPPED_CANCELLED", occurrenceId: 3n });
    const { useCase } = setup(
      [
        target(1),
        target(2),
        target(3, { card: { deletedYn: true, useYn: true } }),
        target(4, { card: { deletedYn: false, useYn: false } })
      ],
      registerMonth
    );

    const result = await useCase.execute("2027-01-01");

    expect(result).toEqual({ created: 0, skipped: 4, failed: 0 });
    expect(registerMonth).toHaveBeenCalledTimes(2);
  });

  it("사용 설정을 켠 계정이 없으면 아무것도 등록하지 않는다", async () => {
    const registerMonth = jest.fn();
    const { useCase, registrationRepository, fixedExpenseRepository } = setup([], registerMonth);
    fixedExpenseRepository.findAllEnabledUserIds.mockResolvedValue([]);
    registrationRepository.findActiveTargets.mockResolvedValue([]);

    expect(await useCase.execute("2027-01-01")).toEqual({ created: 0, skipped: 0, failed: 0 });
    expect(registerMonth).not.toHaveBeenCalled();
  });
});

describe("FixedExpenseRepository.findAllEnabledUserIds", () => {
  it("사용 설정을 켠 계정 ID만 돌려준다", async () => {
    const prisma = {
      userSetting: { findMany: jest.fn().mockResolvedValue([{ userId: 1n }, { userId: 3n }]) }
    };
    const repository = new FixedExpenseRepository(prisma as never);

    await expect(repository.findAllEnabledUserIds()).resolves.toEqual([1n, 3n]);
    expect(prisma.userSetting.findMany).toHaveBeenCalledWith({
      where: { settingKey: "fixed_expense_auto_enabled", settingValue: { equals: true } },
      select: { userId: true }
    });
  });
});

describe("FixedExpenseOccurrenceService", () => {
  it("삭제된 거래의 월별 기록을 CANCELLED로 바꾼다", async () => {
    const occurrenceRepository = {
      cancelByTransactionId: jest.fn().mockResolvedValue(1)
    } as unknown as jest.Mocked<FixedExpenseOccurrenceRepository>;
    const service = new FixedExpenseOccurrenceService(occurrenceRepository);

    await service.cancelByDeletedTransaction(7n, 900n);

    expect(occurrenceRepository.cancelByTransactionId).toHaveBeenCalledWith(7n, 900n);
  });
});
