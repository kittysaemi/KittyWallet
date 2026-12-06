import { TransactionType } from "@prisma/client";
import { PrismaService } from "../src/database/prisma.service";
import { StatisticsRepository } from "../src/modules/statistics/infrastructure/statistics.repository";

describe("StatisticsRepository", () => {
  const prisma = {
    transaction: {
      groupBy: jest.fn(),
      findMany: jest.fn()
    },
    cardInstallment: {
      groupBy: jest.fn()
    },
    transactionItem: {
      findMany: jest.fn()
    },
    cardInstallmentItem: {
      findMany: jest.fn()
    },
    category: {
      findMany: jest.fn()
    },
    account: {
      findMany: jest.fn()
    },
    card: {
      findMany: jest.fn()
    }
  } as unknown as jest.Mocked<PrismaService>;

  const repository = new StatisticsRepository(prisma);

  beforeEach(() => {
    jest.resetAllMocks();
    // 나눠 등록(#461) 항목이 없는 기본 상태. 기존 단일 카테고리 집계 테스트는 항목 pass가 비어 있다고 가정한다.
    prisma.transaction.findMany.mockResolvedValue([]);
    prisma.transactionItem.findMany.mockResolvedValue([]);
    prisma.cardInstallmentItem.findMany.mockResolvedValue([]);
    prisma.category.findMany.mockResolvedValue([]);
    prisma.account.findMany.mockResolvedValue([]);
    prisma.card.findMany.mockResolvedValue([]);
  });

  it("excludes categories disabled for statistics from transaction type aggregation", async () => {
    prisma.transaction.groupBy.mockResolvedValue([]);

    await repository.groupAmountsByTransactionType({
      userId: BigInt(1),
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z")
    });

    expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: {
            categoryUserSettings: {
              none: {
                userId: BigInt(1),
                includeInStatistics: false
              }
            }
          }
        })
      })
    );
  });

  it("keeps show independent when applying category statistics exclusion", async () => {
    prisma.transaction.groupBy.mockResolvedValue([]);

    await repository.groupAmountsByCategory({
      userId: BigInt(1),
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z"),
      transactionType: TransactionType.EXPENSE
    });

    expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.not.objectContaining({
          show: expect.anything()
        })
      })
    );
    expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: expect.objectContaining({
            categoryUserSettings: expect.any(Object)
          })
        })
      })
    );
  });

  it("지출 집계 시 interest를 amount에 합산한다", async () => {
    prisma.transaction.groupBy.mockResolvedValue([
      {
        transactionType: TransactionType.EXPENSE,
        _sum: { amount: { toNumber: () => 10000 }, interest: 500 },
        _count: { transactionId: 1 }
      }
    ] as never);

    const result = await repository.groupAmountsByTransactionType({
      userId: BigInt(1),
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z")
    });

    const expense = result.find((r) => r.transactionType === TransactionType.EXPENSE);
    expect(expense?.amount.toNumber()).toBe(10500);
  });

  describe("groupDailyExpenseAmountsByInstallmentOrigin", () => {
    const condition = {
      userId: BigInt(1),
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z"),
      transactionType: TransactionType.EXPENSE
    };

    it("할부가 아닌 거래만 transactionDate 기준으로 합산한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);

      await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ["transactionDate"],
          where: expect.objectContaining({
            transactionType: TransactionType.EXPENSE,
            installmentId: null
          })
        })
      );
    });

    it("할부는 purchaseDate 기준으로 originalAmount를 합산한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);

      await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(prisma.cardInstallment.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ["purchaseDate"],
          _sum: { originalAmount: true },
          where: expect.objectContaining({
            deletedYn: false,
            purchaseDate: { gte: condition.startDate, lte: condition.endDate }
          })
        })
      );
    });

    it("같은 날짜의 일반 지출과 할부 원금을 합산해 하나의 항목으로 만든다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([
        {
          transactionDate: new Date("2026-06-01T00:00:00.000Z"),
          _sum: { amount: { toNumber: () => 30000 }, interest: 0 }
        }
      ] as never);
      prisma.cardInstallment.groupBy.mockResolvedValue([
        {
          purchaseDate: new Date("2026-06-01T00:00:00.000Z"),
          _sum: { originalAmount: { toNumber: () => 300000 } }
        }
      ] as never);

      const result = await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(result).toHaveLength(1);
      expect(result[0].transactionDate.toISOString()).toBe("2026-06-01T00:00:00.000Z");
      expect(result[0].amount?.toNumber()).toBe(330000);
    });

    it("할부 원금은 구매일 하루에만 반영되고 회차 날짜에는 반영되지 않는다", async () => {
      // 6/1 구매한 3개월 할부 300,000원. 회차 거래(6/1, 7/1, 8/1)는 installmentId가 있어
      // 첫 번째 pass에서 제외되고, 구매일인 6/1에만 원금이 1회 잡힌다.
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([
        {
          purchaseDate: new Date("2026-06-01T00:00:00.000Z"),
          _sum: { originalAmount: { toNumber: () => 300000 } }
        }
      ] as never);

      const result = await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(result).toEqual([
        expect.objectContaining({ transactionDate: new Date("2026-06-01T00:00:00.000Z") })
      ]);
      expect(result[0].amount?.toNumber()).toBe(300000);
    });

    it("날짜 오름차순으로 정렬해 반환한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([
        {
          transactionDate: new Date("2026-06-10T00:00:00.000Z"),
          _sum: { amount: { toNumber: () => 10000 }, interest: 0 }
        }
      ] as never);
      prisma.cardInstallment.groupBy.mockResolvedValue([
        {
          purchaseDate: new Date("2026-06-02T00:00:00.000Z"),
          _sum: { originalAmount: { toNumber: () => 50000 } }
        }
      ] as never);

      const result = await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(result.map((r) => r.transactionDate.toISOString())).toEqual([
        "2026-06-02T00:00:00.000Z",
        "2026-06-10T00:00:00.000Z"
      ]);
    });

    it("계좌로 필터링한 경우 할부 pass를 실행하지 않는다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);

      await repository.groupDailyExpenseAmountsByInstallmentOrigin({
        ...condition,
        walletType: "ACCOUNT"
      });

      expect(prisma.cardInstallment.groupBy).not.toHaveBeenCalled();
    });

    it("카드로 필터링한 경우 해당 카드의 할부만 집계한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);

      await repository.groupDailyExpenseAmountsByInstallmentOrigin({
        ...condition,
        walletType: "CARD",
        walletId: BigInt(7)
      });

      expect(prisma.cardInstallment.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ cardId: BigInt(7) })
        })
      );
    });

    it("통계 제외 카테고리는 할부 집계에서도 제외한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);

      await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(prisma.cardInstallment.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            category: {
              categoryUserSettings: {
                none: { userId: BigInt(1), includeInStatistics: false }
              }
            }
          })
        })
      );
    });
  });

  it("통계 집계는 Transaction.amount와 interest만 사용하며 CardInstallment.originalAmount를 직접 조회하지 않는다", async () => {
    prisma.transaction.groupBy.mockResolvedValue([]);

    await repository.groupAmountsByTransactionType({
      userId: BigInt(1),
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z")
    });

    expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        _sum: expect.objectContaining({ amount: true, interest: true })
      })
    );
    expect(prisma.transaction.groupBy).not.toHaveBeenCalledWith(
      expect.objectContaining({ _sum: expect.objectContaining({ originalAmount: true }) })
    );
  });

  describe("나눠 등록 결제 항목 집계 (#461)", () => {
    const decimal = (value: number) => ({ toNumber: () => value }) as never;
    const condition = {
      userId: BigInt(1),
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z"),
      transactionType: TransactionType.EXPENSE
    };
    const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

    it("기존 pass는 항목이 없는 일시불·할부만 집계한다(나눈 결제 이중 집계 방지)", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);

      await repository.groupCategoryAmountsByInstallmentOrigin(condition);

      expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ installmentId: null, transactionItems: { none: {} } })
        })
      );
      expect(prisma.cardInstallment.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ installmentItems: { none: {} } })
        })
      );
    });

    it("항목 pass는 상위 결제의 대표 카테고리가 아니라 항목 카테고리로 통계 제외를 판단한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);

      await repository.groupCategoryAmountsByInstallmentOrigin(condition);

      const itemWhere = prisma.transactionItem.findMany.mock.calls[0][0].where;
      expect(itemWhere.category).toEqual({
        categoryUserSettings: { none: { userId: BigInt(1), includeInStatistics: false } }
      });
      // 상위 결제 조건에는 카테고리 제외 조건이 없다.
      expect(itemWhere.transaction).not.toHaveProperty("category");
      expect(itemWhere.transaction).toMatchObject({
        deletedYn: false,
        transactionType: TransactionType.EXPENSE,
        installmentId: null
      });
      const installmentItemWhere = prisma.cardInstallmentItem.findMany.mock.calls[0][0].where;
      expect(installmentItemWhere.installment).not.toHaveProperty("category");
      expect(installmentItemWhere.installment).toMatchObject({ deletedYn: false });
    });

    it("일시불 60,000원을 식비·생활비·뷰티로 나누면 항목 금액이 카테고리별로 집계되고 뷰티 제외 시 50,000원이다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);
      // 뷰티(3)는 통계 제외라 DB 조건에서 걸러져 항목 pass에 나오지 않는다.
      prisma.transactionItem.findMany.mockResolvedValue([
        {
          transactionId: BigInt(10),
          categoryId: BigInt(1),
          amount: decimal(32000),
          transaction: {
            transactionDate: day("2026-06-05"),
            walletType: "CARD",
            walletId: BigInt(7)
          }
        },
        {
          transactionId: BigInt(10),
          categoryId: BigInt(2),
          amount: decimal(18000),
          transaction: {
            transactionDate: day("2026-06-05"),
            walletType: "CARD",
            walletId: BigInt(7)
          }
        }
      ] as never);

      const result = await repository.groupCategoryAmountsByInstallmentOrigin(condition);

      expect(
        result.map((r) => [Number(r.categoryId), r.amount.toNumber(), r.transactionCount])
      ).toEqual([
        [1, 32000, 1],
        [2, 18000, 1]
      ]);
    });

    it("같은 결제의 동일 카테고리 항목 행은 1건으로 세고 다른 결제는 따로 센다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([
        {
          categoryId: BigInt(1),
          _sum: { amount: decimal(5000), interest: 0 },
          _count: { _all: 1 }
        }
      ] as never);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);
      const wallet = {
        transactionDate: day("2026-06-05"),
        walletType: "CARD",
        walletId: BigInt(7)
      };
      prisma.transactionItem.findMany.mockResolvedValue([
        {
          transactionId: BigInt(10),
          categoryId: BigInt(1),
          amount: decimal(10000),
          transaction: wallet
        },
        {
          transactionId: BigInt(10),
          categoryId: BigInt(1),
          amount: decimal(2000),
          transaction: wallet
        },
        {
          transactionId: BigInt(10),
          categoryId: BigInt(2),
          amount: decimal(3000),
          transaction: wallet
        },
        {
          transactionId: BigInt(11),
          categoryId: BigInt(1),
          amount: decimal(1000),
          transaction: wallet
        }
      ] as never);

      const result = await repository.groupCategoryAmountsByInstallmentOrigin(condition);
      const food = result.find((r) => r.categoryId === BigInt(1));
      const life = result.find((r) => r.categoryId === BigInt(2));

      // 단일 거래 1건 + 나눈 결제 10(1건) + 나눈 결제 11(1건) = 3건
      expect(food?.transactionCount).toBe(3);
      expect(food?.amount.toNumber()).toBe(18000);
      expect(life?.transactionCount).toBe(1);
    });

    it("나눈 할부는 구매일 원금의 항목 배분만 반영하고 합계는 최초 원금과 같다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);
      const installment = { purchaseDate: day("2026-06-01"), cardId: BigInt(7) };
      prisma.cardInstallmentItem.findMany.mockResolvedValue([
        { installmentId: BigInt(5), categoryId: BigInt(4), amount: decimal(600000), installment },
        { installmentId: BigInt(5), categoryId: BigInt(2), amount: decimal(300000), installment }
      ] as never);

      const result = await repository.groupCategoryAmountsByInstallmentOrigin(condition);

      expect(result.map((r) => [Number(r.categoryId), r.amount.toNumber()])).toEqual([
        [4, 600000],
        [2, 300000]
      ]);
      expect(result.reduce((sum, r) => sum + r.amount.toNumber(), 0)).toBe(900000);
    });

    it("계좌로 필터링하면 할부 항목 pass를 실행하지 않는다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);

      await repository.groupCategoryAmountsByInstallmentOrigin({
        ...condition,
        walletType: "ACCOUNT"
      });

      expect(prisma.cardInstallmentItem.findMany).not.toHaveBeenCalled();
    });

    it("나눈 일시불에 기록된 이자는 대표 카테고리에 귀속하고 건수를 늘리지 않는다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([]);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);
      const wallet = {
        transactionDate: day("2026-06-05"),
        walletType: "CARD",
        walletId: BigInt(7)
      };
      prisma.transactionItem.findMany.mockResolvedValue([
        {
          transactionId: BigInt(10),
          categoryId: BigInt(1),
          amount: decimal(32000),
          transaction: wallet
        },
        {
          transactionId: BigInt(10),
          categoryId: BigInt(2),
          amount: decimal(18000),
          transaction: wallet
        }
      ] as never);
      prisma.transaction.findMany.mockResolvedValue([
        {
          transactionId: BigInt(10),
          categoryId: BigInt(1),
          interest: 700,
          ...wallet
        }
      ] as never);

      const result = await repository.groupCategoryAmountsByInstallmentOrigin(condition);
      const food = result.find((r) => r.categoryId === BigInt(1));

      expect(food?.amount.toNumber()).toBe(32700);
      expect(food?.transactionCount).toBe(1);
      // 이자 조회는 대표 카테고리의 통계 제외를 적용한다(상위 결제 카테고리 조건 유지).
      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            interest: { gt: 0 },
            transactionItems: { some: {} },
            category: expect.any(Object)
          })
        })
      );
    });

    it("히트맵 일별 금액은 항목 금액을 구매일에 합산한다", async () => {
      prisma.transaction.groupBy.mockResolvedValue([
        {
          transactionDate: day("2026-06-05"),
          _sum: { amount: decimal(10000), interest: 0 }
        }
      ] as never);
      prisma.cardInstallment.groupBy.mockResolvedValue([]);
      const wallet = {
        transactionDate: day("2026-06-05"),
        walletType: "CARD",
        walletId: BigInt(7)
      };
      prisma.transactionItem.findMany.mockResolvedValue([
        {
          transactionId: BigInt(10),
          categoryId: BigInt(1),
          amount: decimal(32000),
          transaction: wallet
        },
        {
          transactionId: BigInt(10),
          categoryId: BigInt(2),
          amount: decimal(18000),
          transaction: wallet
        }
      ] as never);
      prisma.cardInstallmentItem.findMany.mockResolvedValue([
        {
          installmentId: BigInt(5),
          categoryId: BigInt(4),
          amount: decimal(900000),
          installment: { purchaseDate: day("2026-06-01"), cardId: BigInt(7) }
        }
      ] as never);

      const result = await repository.groupDailyExpenseAmountsByInstallmentOrigin(condition);

      expect(
        result.map((r) => [r.transactionDate.toISOString().slice(0, 10), r.amount?.toNumber()])
      ).toEqual([
        ["2026-06-01", 900000],
        ["2026-06-05", 60000]
      ]);
      expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ transactionItems: { none: {} } })
        })
      );
    });

    describe("groupExpensesByWalletAndCategory (지출 Sankey)", () => {
      it("할부 회차 금액이 아니라 구매일 원금을 카드·카테고리별로 집계한다", async () => {
        prisma.transaction.groupBy.mockResolvedValue([
          {
            walletId: BigInt(3),
            walletType: "ACCOUNT",
            categoryId: BigInt(1),
            _sum: { amount: decimal(10000), interest: 0 }
          }
        ] as never);
        prisma.cardInstallment.groupBy.mockResolvedValue([
          { cardId: BigInt(7), categoryId: BigInt(2), _sum: { originalAmount: decimal(300000) } }
        ] as never);
        prisma.card.findMany.mockResolvedValue([
          { cardId: BigInt(7), cardName: "신한카드" }
        ] as never);
        prisma.account.findMany.mockResolvedValue([
          { accountId: BigInt(3), accountName: "월급통장" }
        ] as never);

        const result = await repository.groupExpensesByWalletAndCategory(condition);

        expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
          expect.objectContaining({
            by: ["walletId", "walletType", "categoryId"],
            where: expect.objectContaining({ installmentId: null, transactionItems: { none: {} } })
          })
        );
        expect(
          result.map((r) => [
            r.walletType,
            r.walletName,
            Number(r.categoryId),
            r.amount?.toNumber()
          ])
        ).toEqual([
          ["CARD", "신한카드", 2, 300000],
          ["ACCOUNT", "월급통장", 1, 10000]
        ]);
      });

      it("나눈 결제는 같은 지갑에서 항목 카테고리별로 링크가 나뉘고 합은 결제 총액이다", async () => {
        prisma.transaction.groupBy.mockResolvedValue([]);
        prisma.cardInstallment.groupBy.mockResolvedValue([]);
        const wallet = {
          transactionDate: day("2026-06-05"),
          walletType: "CARD",
          walletId: BigInt(7)
        };
        prisma.transactionItem.findMany.mockResolvedValue([
          {
            transactionId: BigInt(10),
            categoryId: BigInt(1),
            amount: decimal(32000),
            transaction: wallet
          },
          {
            transactionId: BigInt(10),
            categoryId: BigInt(2),
            amount: decimal(18000),
            transaction: wallet
          },
          {
            transactionId: BigInt(10),
            categoryId: BigInt(3),
            amount: decimal(10000),
            transaction: wallet
          }
        ] as never);
        prisma.card.findMany.mockResolvedValue([
          { cardId: BigInt(7), cardName: "신한카드" }
        ] as never);

        const result = await repository.groupExpensesByWalletAndCategory(condition);

        expect(result).toHaveLength(3);
        expect(result.every((r) => r.walletName === "신한카드")).toBe(true);
        expect(result.reduce((sum, r) => sum + (r.amount?.toNumber() ?? 0), 0)).toBe(60000);
      });
    });
  });
});
