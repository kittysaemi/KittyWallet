import { HttpException } from "@nestjs/common";
import { SyncService } from "../src/modules/sync/application/sync.service";
import { TransactionsService } from "../src/modules/transactions/application/transactions.service";
import { PrismaService } from "../src/database/prisma.service";

jest.mock("../src/common/utils/date.util", () => ({
  getTodayInTimezone: jest.fn(() => "2026-06-20")
}));

const mockPrisma = {
  syncClient: {
    upsert: jest.fn(),
    update: jest.fn()
  },
  transaction: {
    findFirst: jest.fn(),
    update: jest.fn()
  },
  syncHistory: {
    create: jest.fn()
  }
} as unknown as PrismaService;

const mockTransactionsService = {
  createTransaction: jest.fn(),
  updateTransaction: jest.fn(),
  deleteTransaction: jest.fn()
} as unknown as TransactionsService;

const BASE_CLIENT = {
  syncClientId: 1n,
  clientId: "client-1",
  userId: 1n,
  deviceName: "test",
  platform: "WEB",
  lastSyncedAt: null,
  createdAt: new Date(),
  updatedAt: new Date()
};

const NOW_ISO = new Date("2026-06-20T10:00:00Z").toISOString();

describe("SyncService - 카드할부 동기화", () => {
  let service: SyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SyncService(mockPrisma, mockTransactionsService);
    (mockPrisma.syncClient.upsert as jest.Mock).mockResolvedValue(BASE_CLIENT);
    (mockPrisma.syncClient.update as jest.Mock).mockResolvedValue(BASE_CLIENT);
    (mockPrisma.syncHistory.create as jest.Mock).mockResolvedValue({});
    (mockPrisma.transaction.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.transaction.update as jest.Mock).mockResolvedValue({});
  });

  describe("CREATE - 카드할부 payload 처리", () => {
    it("installment 포함 payload 전달 시 installmentMonths와 함께 createTransaction 호출된다", async () => {
      (mockTransactionsService.createTransaction as jest.Mock).mockResolvedValue({
        transaction_id: 101,
        updated_at: NOW_ISO,
        synced_at: null,
        installment_id: 10,
        transactions: [
          { transaction_id: 101, installment_seq: 1, amount: 40000, transaction_date: "2026-06-20" },
          { transaction_id: 102, installment_seq: 2, amount: 40000, transaction_date: "2026-07-20" },
          { transaction_id: 103, installment_seq: 3, amount: 40000, transaction_date: "2026-08-20" }
        ]
      });

      await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-001",
            server_id: null,
            sync_action: "CREATE",
            payload: {
              wallet_type: "CARD",
              wallet_id: 1,
              category_id: 2,
              transaction_type: "EXPENSE",
              amount: 120000,
              transaction_date: "2026-06-20",
              memo: "냉장고 구매",
              installment: { installment_months: 3 }
            }
          }
        ]
      });

      expect(mockTransactionsService.createTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ installmentMonths: 3 })
      );
    });

    it("할부 CREATE 성공 시 syncClientId/clientTempId를 createTransaction에 직접 전달해 원자적으로 설정한다", async () => {
      (mockTransactionsService.createTransaction as jest.Mock).mockResolvedValue({
        transaction_id: 101,
        updated_at: NOW_ISO,
        synced_at: null,
        installment_id: 10,
        transactions: [
          { transaction_id: 101, installment_seq: 1, amount: 40000, transaction_date: "2026-06-20" },
          { transaction_id: 102, installment_seq: 2, amount: 40000, transaction_date: "2026-07-20" },
          { transaction_id: 103, installment_seq: 3, amount: 40000, transaction_date: "2026-08-20" }
        ]
      });

      const result = await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-001",
            server_id: null,
            sync_action: "CREATE",
            payload: {
              wallet_type: "CARD",
              wallet_id: 1,
              category_id: 2,
              transaction_type: "EXPENSE",
              amount: 120000,
              transaction_date: "2026-06-20",
              installment: { installment_months: 3 }
            }
          }
        ]
      });

      // 원자적 설정: createTransaction에 syncClientId/clientTempId 직접 전달
      expect(mockTransactionsService.createTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          syncClientId: BASE_CLIENT.syncClientId,
          clientTempId: "temp-001"
        })
      );
      // 별도 update/updateMany 호출 없음
      expect(mockPrisma.transaction.update).not.toHaveBeenCalled();
      expect(result.items[0].sync_result).toBe("SUCCESS");
      expect(result.items[0].server_id).toBe(101);
    });

    it("할부 CREATE 동일 client_temp_id 재전송 시 DUPLICATE_IGNORED를 반환한다", async () => {
      (mockPrisma.transaction.findFirst as jest.Mock).mockResolvedValue({
        transactionId: 101n,
        syncedAt: new Date("2026-06-20T10:00:00Z"),
        updatedAt: new Date("2026-06-20T10:00:00Z")
      });

      const result = await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-001",
            server_id: null,
            sync_action: "CREATE",
            payload: {
              wallet_type: "CARD",
              wallet_id: 1,
              category_id: 2,
              transaction_type: "EXPENSE",
              amount: 120000,
              transaction_date: "2026-06-20",
              installment: { installment_months: 3 }
            }
          }
        ]
      });

      expect(mockTransactionsService.createTransaction).not.toHaveBeenCalled();
      expect(result.items[0].sync_result).toBe("DUPLICATE_IGNORED");
      expect(result.items[0].server_id).toBe(101);
    });

    it("installment 없는 일반 거래 CREATE는 syncClientId/clientTempId를 createTransaction에 직접 전달한다", async () => {
      (mockTransactionsService.createTransaction as jest.Mock).mockResolvedValue({
        transaction_id: 200,
        updated_at: NOW_ISO,
        synced_at: null
      });

      const result = await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-002",
            server_id: null,
            sync_action: "CREATE",
            payload: {
              wallet_type: "ACCOUNT",
              wallet_id: 1,
              category_id: 2,
              transaction_type: "EXPENSE",
              amount: 50000,
              transaction_date: "2026-06-20"
            }
          }
        ]
      });

      expect(mockTransactionsService.createTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          syncClientId: BASE_CLIENT.syncClientId,
          clientTempId: "temp-002"
        })
      );
      expect(mockTransactionsService.createTransaction).toHaveBeenCalledWith(
        expect.not.objectContaining({ installmentMonths: expect.anything() })
      );
      // CREATE는 별도 update 없음 (원자적으로 처리됨)
      expect(mockPrisma.transaction.update).not.toHaveBeenCalled();
      expect(result.items[0].sync_result).toBe("SUCCESS");
    });
  });

  describe("UPDATE/DELETE 회귀 확인", () => {
    it("UPDATE sync_action은 updateTransaction을 호출한다", async () => {
      (mockTransactionsService.updateTransaction as jest.Mock).mockResolvedValue({
        transaction_id: 200,
        wallet_type: "ACCOUNT",
        wallet_id: 1,
        transaction_type: "EXPENSE",
        amount: 60000,
        transaction_date: "2026-06-20",
        updated_at: NOW_ISO
      });

      const result = await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-003",
            server_id: 200,
            sync_action: "UPDATE",
            payload: { amount: 60000, transaction_date: "2026-06-20" }
          }
        ]
      });

      expect(mockTransactionsService.updateTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ transactionId: 200n, userId: 1n })
      );
      expect(result.items[0].sync_result).toBe("SUCCESS");
    });

    it("DELETE sync_action은 deleteTransaction을 호출한다", async () => {
      (mockTransactionsService.deleteTransaction as jest.Mock).mockResolvedValue({
        transaction_id: 200,
        deleted_yn: true,
        updated_at: NOW_ISO
      });

      const result = await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-004",
            server_id: 200,
            sync_action: "DELETE",
            payload: {}
          }
        ]
      });

      expect(mockTransactionsService.deleteTransaction).toHaveBeenCalledWith(200n, 1n);
      expect(result.items[0].sync_result).toBe("SUCCESS");
    });

    it("createTransaction 실패 시 FAILED를 반환하고 Queue 항목을 유지한다", async () => {
      (mockTransactionsService.createTransaction as jest.Mock).mockRejectedValue(
        new Error("TX_004")
      );

      const result = await service.upload({
        userId: 1n,
        clientId: "client-1",
        items: [
          {
            client_temp_id: "temp-005",
            server_id: null,
            sync_action: "CREATE",
            payload: {
              wallet_type: "CARD",
              wallet_id: 999,
              category_id: 2,
              transaction_type: "EXPENSE",
              amount: 50000,
              transaction_date: "2026-06-20"
            }
          }
        ]
      });

      expect(result.items[0].sync_result).toBe("FAILED");
    });
  });
});

describe("SyncService - n월 현금 동일 사용 (next_month_cash_yn, #426)", () => {
  let service: SyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SyncService(mockPrisma, mockTransactionsService);
    (mockPrisma.syncClient.upsert as jest.Mock).mockResolvedValue(BASE_CLIENT);
    (mockPrisma.syncClient.update as jest.Mock).mockResolvedValue(BASE_CLIENT);
    (mockPrisma.syncHistory.create as jest.Mock).mockResolvedValue({});
    (mockPrisma.transaction.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.transaction.update as jest.Mock).mockResolvedValue({});
    (mockTransactionsService.createTransaction as jest.Mock).mockResolvedValue({
      transaction_id: 300,
      updated_at: NOW_ISO,
      synced_at: null
    });
    (mockTransactionsService.updateTransaction as jest.Mock).mockResolvedValue({
      transaction_id: 300,
      wallet_type: "ACCOUNT",
      wallet_id: 1,
      transaction_type: "EXPENSE",
      amount: 50000,
      transaction_date: "2026-06-20",
      updated_at: NOW_ISO
    });
  });

  const createPayload = {
    wallet_type: "ACCOUNT",
    wallet_id: 1,
    category_id: 2,
    transaction_type: "EXPENSE",
    amount: 50000,
    transaction_date: "2026-06-20"
  };

  it("CREATE payload의 next_month_cash_yn=true를 전달한다", async () => {
    await service.upload({
      userId: 1n,
      clientId: "client-1",
      items: [
        {
          client_temp_id: "temp-401",
          server_id: null,
          sync_action: "CREATE",
          payload: { ...createPayload, next_month_cash_yn: true }
        }
      ]
    });

    expect(mockTransactionsService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ nextMonthCashYn: true })
    );
  });

  it("CREATE payload에 값이 없으면 false로 전달한다", async () => {
    await service.upload({
      userId: 1n,
      clientId: "client-1",
      items: [
        { client_temp_id: "temp-402", server_id: null, sync_action: "CREATE", payload: createPayload }
      ]
    });

    expect(mockTransactionsService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ nextMonthCashYn: false })
    );
  });

  it("UPDATE payload에 값이 있으면 전달하고, 없으면 undefined(기존 값 유지)로 전달한다", async () => {
    await service.upload({
      userId: 1n,
      clientId: "client-1",
      items: [
        {
          client_temp_id: "temp-403",
          server_id: 300,
          sync_action: "UPDATE",
          payload: { next_month_cash_yn: false }
        },
        {
          client_temp_id: "temp-404",
          server_id: 300,
          sync_action: "UPDATE",
          payload: { amount: 60000 }
        }
      ]
    });

    const calls = (mockTransactionsService.updateTransaction as jest.Mock).mock.calls;
    expect(calls[0][0]).toMatchObject({ nextMonthCashYn: false });
    expect(calls[1][0].nextMonthCashYn).toBeUndefined();
  });
});

describe("SyncService - 카드 결제 나눠 등록 (#461, 온라인 전용)", () => {
  let service: SyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SyncService(mockPrisma, mockTransactionsService);
    (mockPrisma.syncClient.upsert as jest.Mock).mockResolvedValue(BASE_CLIENT);
    (mockPrisma.syncClient.update as jest.Mock).mockResolvedValue(BASE_CLIENT);
    (mockPrisma.syncHistory.create as jest.Mock).mockResolvedValue({});
    (mockPrisma.transaction.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.transaction.update as jest.Mock).mockResolvedValue({});
  });

  it("CREATE payload에 allocations가 있어도 서비스로 전달하지 않는다(Sync Queue payload에는 allocations가 없다)", async () => {
    (mockTransactionsService.createTransaction as jest.Mock).mockResolvedValue({
      transaction_id: 300,
      updated_at: NOW_ISO,
      synced_at: null
    });

    await service.upload({
      userId: 1n,
      clientId: "client-1",
      items: [
        {
          client_temp_id: "temp-split-1",
          server_id: null,
          sync_action: "CREATE",
          payload: {
            wallet_type: "CARD",
            wallet_id: 1,
            category_id: 2,
            transaction_type: "EXPENSE",
            amount: 60000,
            transaction_date: "2026-06-20",
            allocations: [{ category_id: 1, amount: 60000 }]
          }
        }
      ]
    });

    const call = (mockTransactionsService.createTransaction as jest.Mock).mock.calls[0][0];
    expect(call).not.toHaveProperty("allocations");
    expect(call).toMatchObject({ categoryId: 2n, amount: 60000 });
  });

  it("UPDATE payload에 allocations가 있어도 서비스로 전달하지 않는다", async () => {
    (mockTransactionsService.updateTransaction as jest.Mock).mockResolvedValue({
      transaction_id: 300,
      wallet_type: "CARD",
      wallet_id: 1,
      transaction_type: "EXPENSE",
      amount: 60000,
      transaction_date: "2026-06-20",
      category_split_yn: false,
      updated_at: NOW_ISO
    });

    await service.upload({
      userId: 1n,
      clientId: "client-1",
      items: [
        {
          client_temp_id: "temp-split-2",
          server_id: 300,
          sync_action: "UPDATE",
          payload: { memo: "메모", allocations: [{ category_id: 1, amount: 60000 }] }
        }
      ]
    });

    const call = (mockTransactionsService.updateTransaction as jest.Mock).mock.calls[0][0];
    expect(call).not.toHaveProperty("allocations");
  });

  it("나눈 결제의 금액·카테고리를 allocations 없이 바꾸는 오프라인 UPDATE는 TX_010 오류로 FAILED 처리한다", async () => {
    (mockTransactionsService.updateTransaction as jest.Mock).mockRejectedValue(
      new HttpException(
        { code: "TX_010", message: "나눈 결제의 금액을 바꾸려면 나눈 항목도 함께 보내야 합니다." },
        400
      )
    );

    const result = await service.upload({
      userId: 1n,
      clientId: "client-1",
      items: [
        {
          client_temp_id: "temp-split-3",
          server_id: 300,
          sync_action: "UPDATE",
          payload: { amount: 70000 }
        }
      ]
    });

    expect(result.items[0]).toMatchObject({ sync_result: "FAILED", error_code: "TX_010" });
  });
});
