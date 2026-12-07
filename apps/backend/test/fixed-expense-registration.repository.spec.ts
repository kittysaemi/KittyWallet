import { Prisma } from "@prisma/client";
import { FixedExpenseRegistrationRepository } from "../src/modules/fixed-expense/infrastructure/fixed-expense-registration.repository";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const input = (overrides = {}) => ({
  autoItemId: 10n,
  userId: 7n,
  cardId: 2n,
  categoryId: 3n,
  amount: new Prisma.Decimal(17000),
  memo: "tving",
  targetMonth: d("2027-01-01"),
  scheduledDate: d("2027-01-20"),
  origin: "MANUAL" as const,
  reviveCancelled: true,
  now: new Date("2027-01-10T00:00:00.000Z"),
  ...overrides
});

function setup(existing: unknown) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    cardFixedExpenseOccurrence: {
      findUnique: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockResolvedValue({ occurrenceId: 50n }),
      update: jest.fn().mockResolvedValue({ occurrenceId: 50n })
    },
    transaction: { create: jest.fn().mockResolvedValue({ transactionId: 900n }) }
  };
  const prisma = {
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    cardFixedExpenseOccurrence: { findUnique: jest.fn() },
    transaction: { updateMany: jest.fn() }
  };
  return { tx, prisma, repository: new FixedExpenseRegistrationRepository(prisma as never) };
}

describe("FixedExpenseRegistrationRepository.registerMonth", () => {
  it("계정 락을 잡고 자동등록 거래(card·일시불·auto_registered_yn)와 월별 기록을 한 트랜잭션으로 만든다", async () => {
    const { tx, repository } = setup(null);

    const result = await repository.registerMonth(input());

    expect(result).toEqual({ kind: "CREATED", occurrenceId: 50n, transactionId: 900n });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 7n,
        walletId: 2n,
        categoryId: 3n,
        walletType: "CARD",
        transactionType: "EXPENSE",
        transactionDate: d("2027-01-20"),
        fixedExpenseYn: true,
        autoRegisteredYn: true,
        deletedYn: false
      })
    });
    expect(tx.cardFixedExpenseOccurrence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        autoItemId: 10n,
        targetMonth: d("2027-01-01"),
        scheduledDate: d("2027-01-20"),
        status: "REGISTERED",
        transactionId: 900n,
        origin: "MANUAL"
      })
    });
  });

  it("이번 달 거래가 이미 연결되어 있으면 새 거래를 만들지 않는다", async () => {
    const { tx, repository } = setup({
      occurrenceId: 50n,
      status: "REGISTERED",
      transactionId: 800n,
      transaction: { deletedYn: false }
    });

    await expect(repository.registerMonth(input())).resolves.toEqual({
      kind: "ALREADY_REGISTERED",
      occurrenceId: 50n,
      transactionId: 800n
    });
    expect(tx.transaction.create).not.toHaveBeenCalled();
  });

  it("CANCELLED 기록은 등록 버튼(reviveCancelled)이면 같은 기록을 REGISTERED로 되살린다", async () => {
    const { tx, repository } = setup({
      occurrenceId: 50n,
      status: "CANCELLED",
      transactionId: 800n,
      transaction: { deletedYn: true }
    });

    const result = await repository.registerMonth(input());

    expect(result).toEqual({ kind: "CREATED", occurrenceId: 50n, transactionId: 900n });
    expect(tx.cardFixedExpenseOccurrence.create).not.toHaveBeenCalled();
    expect(tx.cardFixedExpenseOccurrence.update).toHaveBeenCalledWith({
      where: { occurrenceId: 50n },
      data: expect.objectContaining({ status: "REGISTERED", transactionId: 900n, origin: "MANUAL" })
    });
  });

  it("1일 00:00 자동등록은 취소된 달을 되살리지 않는다", async () => {
    const { tx, repository } = setup({
      occurrenceId: 50n,
      status: "CANCELLED",
      transactionId: 800n,
      transaction: { deletedYn: true }
    });

    await expect(
      repository.registerMonth(input({ origin: "SCHEDULER", reviveCancelled: false }))
    ).resolves.toEqual({ kind: "SKIPPED_CANCELLED", occurrenceId: 50n });
    expect(tx.transaction.create).not.toHaveBeenCalled();
  });

  it("락을 우회한 동시 요청의 유니크 위반(P2002)은 중복 결과로 돌려준다", async () => {
    const { prisma, repository } = setup(null);
    prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "test" })
    );
    prisma.cardFixedExpenseOccurrence.findUnique.mockResolvedValue({
      occurrenceId: 51n,
      transactionId: 901n
    });

    await expect(repository.registerMonth(input())).resolves.toEqual({
      kind: "ALREADY_REGISTERED",
      occurrenceId: 51n,
      transactionId: 901n
    });
  });

  it("그 밖의 오류는 그대로 던진다", async () => {
    const { prisma, repository } = setup(null);
    prisma.$transaction.mockRejectedValueOnce(new Error("db down"));
    await expect(repository.registerMonth(input())).rejects.toThrow("db down");
  });
});
