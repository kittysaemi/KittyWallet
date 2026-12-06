import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TransactionForm } from "./TransactionForm";
import { accountApi } from "../../entities/account/api/accountApi";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { iconApi } from "../../entities/icon/api/iconApi";
import { transactionApi } from "../../entities/transaction/api/transactionApi";
import { usePwaStore } from "../../pwa/state/pwa.store";
import type { TransactionDetailItem } from "../../entities/transaction/model/transaction.types";

vi.mock("../../shared/hooks/useTimezone", () => ({ useTimezone: () => "Asia/Seoul" }));
vi.mock("../../entities/account/api/accountApi", () => ({ accountApi: { getAccounts: vi.fn() } }));
vi.mock("../../entities/card/api/cardApi", () => ({ cardApi: { getCards: vi.fn() } }));
vi.mock("../../entities/category/api/categoryApi", () => ({ categoryApi: { getCategories: vi.fn() } }));
vi.mock("../../entities/icon/api/iconApi", () => ({ iconApi: { getIcons: vi.fn() } }));
vi.mock("../../entities/transaction/api/transactionApi", () => ({
  transactionApi: {
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
    convertToInstallment: vi.fn(),
    reclassifyInstallment: vi.fn()
  }
}));
vi.mock("../../pwa/cache/cacheInvalidation", () => ({
  invalidateTransactionCaches: vi.fn().mockResolvedValue(undefined)
}));
vi.mock("../../pwa/sync/syncQueue.service", () => ({
  runSyncQueue: vi.fn().mockResolvedValue(undefined)
}));

const account = {
  account_id: 1,
  account_name: "생활통장",
  icon_id: 0,
  initial_balance: 0,
  current_balance: 1000000,
  allow_negative_balance: false,
  negative_balance_limit: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z"
};
const cards = [
  { card_id: 1, card_name: "삼성카드", icon_id: 0, use_yn: true, created_at: "", updated_at: "" },
  { card_id: 2, card_name: "국민카드", icon_id: 0, use_yn: true, created_at: "", updated_at: "" }
];
const categories = [
  { category_id: 1, category_name: "식비", icon_id: 0 },
  { category_id: 4, category_name: "생활", icon_id: 0 },
  { category_id: 9, category_name: "미용", icon_id: 0 }
];

const makeResponse = <T,>(items: T[]) => ({ success: true as const, data: { items }, error: null });

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  usePwaStore.getState().setNetworkStatus("online");
  vi.mocked(accountApi.getAccounts).mockResolvedValue(makeResponse([account]));
  vi.mocked(cardApi.getCards).mockResolvedValue(makeResponse(cards));
  vi.mocked(categoryApi.getCategories).mockResolvedValue(makeResponse(categories) as never);
  vi.mocked(iconApi.getIcons).mockResolvedValue(makeResponse([]));
  vi.mocked(transactionApi.createTransaction).mockResolvedValue({
    success: true,
    data: null,
    error: null
  } as never);
  vi.mocked(transactionApi.updateTransaction).mockResolvedValue({
    success: true,
    data: null,
    error: null
  } as never);
  vi.mocked(transactionApi.reclassifyInstallment).mockResolvedValue({
    success: true,
    data: null,
    error: null
  } as never);
});



function sheet() {
  return within(screen.getByRole("dialog", { name: "카테고리 나누기" }));
}
async function pickCategory(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: "카테고리 선택" }));
  await userEvent.click(await screen.findByRole("button", { name }));
}

const savedLumpSplit: TransactionDetailItem = {
  transaction_id: 100,
  wallet_type: "CARD",
  wallet_id: 1,
  wallet_name: "삼성카드",
  wallet_deleted: false,
  category_id: 1,
  category_name: "식비",
  transaction_type: "EXPENSE",
  amount: 60000,
  memo: null,
  transaction_date: "2026-06-15",
  category_split_yn: true,
  created_at: "2026-06-15T00:00:00Z",
  updated_at: "2026-06-15T00:00:00Z",
  allocations: [
    { category_id: 1, category_name: "식비", icon_id: 0, amount: 40000, item_name: "식재료", sort_order: 1 },
    { category_id: 4, category_name: "생활", icon_id: 0, amount: 20000, item_name: null, sort_order: 2 }
  ]
};

async function release() {
  await screen.findByTestId("split-summary");
  await userEvent.click(screen.getByRole("button", { name: "나누기" }));
  await userEvent.click(sheet().getByRole("button", { name: "나누기 해제" }));
}

describe("나누기 해제 후 되살아나지 않는다 (#461 회귀)", () => {
  it("해제하면 요약과 카테고리가 비워지고, 같은 카테고리를 다시 골라도 나눔이 다시 나타나지 않는다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} transactionId={100} initialData={savedLumpSplit} />, {
      wrapper: createWrapper()
    });
    await release();

    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "카테고리 선택" })).toBeInTheDocument();
    await pickCategory("식비");
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /식비/ })).toBeInTheDocument();
  });

  it("해제 후 나누기를 다시 열면 이전 항목이 복원되지 않고 선택한 카테고리 한 줄로 시작한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} transactionId={100} initialData={savedLumpSplit} />, {
      wrapper: createWrapper()
    });
    await release();
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));

    const dialog = sheet();
    expect(dialog.getByLabelText("항목 1 금액")).toHaveValue("60,000");
    expect(dialog.queryByLabelText("항목 2 금액")).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "나누기 해제" })).not.toBeInTheDocument();
    expect(dialog.getByLabelText("항목 1 품목명")).toHaveValue("");
  });

  it("해제 후 카테고리를 다시 골라 저장하면 allocations:null과 그 카테고리만 보낸다", async () => {
    const onSuccess = vi.fn();
    render(<TransactionForm onSuccess={onSuccess} transactionId={100} initialData={savedLumpSplit} />, {
      wrapper: createWrapper()
    });
    await release();
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(transactionApi.updateTransaction).mock.calls[0][1];
    expect(payload).toMatchObject({ category_id: 1, allocations: null });
  });

  it("저장 후 같은 거래를 다시 열면(서버가 해제된 상세를 돌려줌) 나눔이 없다", async () => {
    const released: TransactionDetailItem = { ...savedLumpSplit, category_split_yn: false, allocations: [] };
    render(<TransactionForm onSuccess={vi.fn()} transactionId={100} initialData={released} />, {
      wrapper: createWrapper()
    });
    await screen.findByRole("button", { name: /식비/ });
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
  });
});

describe("나누기 해제 후 원래 카테고리를 다시 골라도 되살아나지 않는다 - 등록 화면·대표가 아닌 카테고리 (#461 회귀)", () => {
  it("등록 화면: 카테고리를 고르고 나눈 뒤 해제하고 같은 카테고리를 다시 고르면 나눔이 없고 allocations도 보내지 않는다", async () => {
    vi.mocked(transactionApi.createTransaction).mockResolvedValue({ success: true, data: null, error: null } as never);
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await userEvent.click(await screen.findByRole("button", { name: "지갑 선택" }));
    await userEvent.click(await screen.findByRole("button", { name: "삼성카드" }));
    await pickCategory("생활");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.clear(sheet().getByLabelText("항목 1 금액"));
    await userEvent.type(sheet().getByLabelText("항목 1 금액"), "20000");
    await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
    await userEvent.selectOptions(sheet().getByLabelText("항목 2 카테고리"), "식비");
    await userEvent.type(sheet().getByLabelText("항목 2 금액"), "40000");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));
    // 표시 이름 기본값은 나누기 전에 고른 카테고리명(생활)이다. 대표 카테고리(식비)와 별개이다.
    expect(screen.getByTestId("split-summary")).toHaveTextContent("생활");

    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "나누기 해제" }));
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    // 나누기 전에 처음 골랐던 카테고리(생활, 대표가 아님)를 다시 고른다.
    await pickCategory("생활");
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    const payload = vi.mocked(transactionApi.createTransaction).mock.calls[0][0];
    expect(payload.category_id).toBe(4);
    expect(payload).not.toHaveProperty("allocations");
  });

  it("수정 화면: 대표가 아닌 카테고리를 다시 골라 저장해도 allocations:null과 그 카테고리를 보낸다", async () => {
    const onSuccess = vi.fn();
    render(<TransactionForm onSuccess={onSuccess} transactionId={100} initialData={savedLumpSplit} />, {
      wrapper: createWrapper()
    });
    await release();
    await pickCategory("미용");
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({
      category_id: 9,
      allocations: null
    });
  });
});
