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

vi.mock("../../shared/hooks/useTimezone", () => ({ useTimezone: () => "Asia/Seoul" }));
vi.mock("../../entities/account/api/accountApi", () => ({ accountApi: { getAccounts: vi.fn() } }));
vi.mock("../../entities/card/api/cardApi", () => ({ cardApi: { getCards: vi.fn() } }));
vi.mock("../../entities/category/api/categoryApi", () => ({ categoryApi: { getCategories: vi.fn() } }));
vi.mock("../../entities/icon/api/iconApi", () => ({ iconApi: { getIcons: vi.fn() } }));
vi.mock("../../entities/transaction/api/transactionApi", () => ({
  transactionApi: {
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
    convertToInstallment: vi.fn()
  }
}));
vi.mock("../../pwa/cache/cacheInvalidation", () => ({
  invalidateTransactionCaches: vi.fn().mockResolvedValue(undefined),
  invalidateCategoryCaches: vi.fn().mockResolvedValue(undefined)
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
  vi.mocked(categoryApi.getCategories).mockImplementation((async (show?: boolean) =>
    makeResponse(show === false ? [{ category_id: 20, category_name: "문화", icon_id: 0 }] : categories)) as never);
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
});

async function openSheet(amount: string) {
  render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
  await userEvent.click(await screen.findByRole("button", { name: "지갑 선택" }));
  await userEvent.click(await screen.findByRole("button", { name: "삼성카드" }));
  await userEvent.type(screen.getByLabelText("금액"), amount);
  await userEvent.click(screen.getByRole("button", { name: "나누기" }));
  return within(screen.getByRole("dialog", { name: "카테고리 나누기" }));
}

type Sheet = Awaited<ReturnType<typeof openSheet>>;

async function typeCategory(dialog: Sheet, index: number, name: string) {
  await userEvent.selectOptions(dialog.getByLabelText(`항목 ${index} 카테고리`), "직접 입력");
  await userEvent.type(dialog.getByLabelText(`항목 ${index} 카테고리명`), name);
}

describe("나누기 카테고리 직접 입력 (#461)", () => {
  it("직접 입력은 카테고리 목록 맨 마지막에 있고, 이름이 비어 있으면 확인할 수 없다", async () => {
    const dialog = await openSheet("60000");
    const options = within(dialog.getByLabelText("항목 1 카테고리")).getAllByRole("option");
    expect(options[options.length - 1]).toHaveTextContent("직접 입력");

    await userEvent.selectOptions(dialog.getByLabelText("항목 1 카테고리"), "직접 입력");
    expect(dialog.getByRole("button", { name: "확인" })).toBeDisabled();
  });

  it("항목 1개를 직접 입력하면 category_id 대신 category_name으로 저장한다", async () => {
    const dialog = await openSheet("60000");
    await typeCategory(dialog, 1, "반려동물");
    await userEvent.click(dialog.getByRole("button", { name: "확인" }));
    expect(screen.getByRole("button", { name: "반려동물" })).toBeInTheDocument();
    expect(transactionApi.createTransaction).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    await waitFor(() => expect(transactionApi.createTransaction).toHaveBeenCalled());
    const payload = vi.mocked(transactionApi.createTransaction).mock.calls[0][0];
    expect(payload.category_name).toBe("반려동물");
    expect(payload).not.toHaveProperty("category_id");
    expect(payload).not.toHaveProperty("allocations");
  });

  it("나눈 항목의 직접 입력은 항목의 category_name으로 보낸다", async () => {
    const dialog = await openSheet("60000");
    await userEvent.selectOptions(dialog.getByLabelText("항목 1 카테고리"), "식비");
    await userEvent.clear(dialog.getByLabelText("항목 1 금액"));
    await userEvent.type(dialog.getByLabelText("항목 1 금액"), "20000");
    await userEvent.click(dialog.getByRole("button", { name: "항목 추가" }));
    await typeCategory(dialog, 2, "반려동물");
    await userEvent.type(dialog.getByLabelText("항목 2 금액"), "40000");
    await userEvent.click(dialog.getByRole("button", { name: "확인" }));

    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    await waitFor(() => expect(transactionApi.createTransaction).toHaveBeenCalled());
    const payload = vi.mocked(transactionApi.createTransaction).mock.calls[0][0];
    expect(payload.allocations).toEqual([
      { category_id: 1, amount: 20000 },
      { category_name: "반려동물", amount: 40000 }
    ]);
    expect(payload).not.toHaveProperty("category_id");
  });

  it("숨김 카테고리와 같은 이름이면 창을 닫지 않고 안내한다", async () => {
    const dialog = await openSheet("60000");
    await typeCategory(dialog, 1, "문화");
    await waitFor(() => expect(categoryApi.getCategories).toHaveBeenCalledWith(false));
    await userEvent.click(dialog.getByRole("button", { name: "확인" }));

    expect(dialog.getByRole("alert")).toHaveTextContent("'문화' 카테고리는 숨김 상태입니다.");
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).toBeInTheDocument();
  });
});
