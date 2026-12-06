import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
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

const unsplitInstallment: TransactionDetailItem = {
  transaction_id: 200,
  wallet_type: "CARD",
  wallet_id: 1,
  wallet_name: "삼성카드",
  wallet_deleted: false,
  category_id: 1,
  category_name: "식비",
  transaction_type: "EXPENSE",
  amount: 20000,
  interest: 500,
  memo: null,
  transaction_date: "2026-06-01",
  category_split_yn: false,
  allocations: [],
  installment_id: 7,
  installment_seq: 1,
  installment_total_count: 3,
  installment_info: {
    original_amount: 60000,
    current_total_amount: 61500,
    remaining_amount: 40000,
    installment_months: 3,
    purchase_date: "2026-06-01",
    installment_items: []
  },
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z"
};

const splitInstallment: TransactionDetailItem = {
  ...unsplitInstallment,
  category_split_yn: true,
  split_display_name: "이사 가전",
  allocations: [
    { category_id: 1, category_name: "식비", icon_id: 0, amount: 40000, item_name: "식재료", sort_order: 1 },
    { category_id: 4, category_name: "생활", icon_id: 0, amount: 20000, item_name: null, sort_order: 2 }
  ]
};

function renderEdit(data: TransactionDetailItem, onSuccess = vi.fn()) {
  render(<TransactionForm onSuccess={onSuccess} transactionId={200} initialData={data} />, {
    wrapper: createWrapper()
  });
  return onSuccess;
}

async function pickCategory(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: "카테고리 선택" }));
  await userEvent.click(await screen.findByRole("button", { name }));
}

async function splitUnsplitInstallmentIntoTwo() {
  await userEvent.click(await screen.findByRole("button", { name: "나누기" }));
  const dialog = sheet();
  await userEvent.clear(dialog.getByLabelText("항목 1 금액"));
  await userEvent.type(dialog.getByLabelText("항목 1 금액"), "40000");
  await userEvent.click(dialog.getByRole("button", { name: "항목 추가" }));
  await userEvent.selectOptions(dialog.getByLabelText("항목 2 카테고리"), "생활");
  await userEvent.type(dialog.getByLabelText("항목 2 금액"), "20000");
  await userEvent.click(dialog.getByRole("button", { name: "확인" }));
}

describe("TransactionForm 수정 - 할부 거래 나누기 (#461)", () => {
  it("나누지 않은 할부 회차도 카테고리 옆에 나누기 버튼을 보이고, 단일 카테고리 선택칸은 잠겨 있다", async () => {
    renderEdit(unsplitInstallment);
    expect(await screen.findByRole("button", { name: "나누기" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /식비/ })).toBeDisabled();
  });

  it("편집 창의 합계 기준은 최초 원금이고 화면에는 나눌 금액으로 표기하며 이자는 나누지 않는다", async () => {
    renderEdit(unsplitInstallment);
    await userEvent.click(await screen.findByRole("button", { name: "나누기" }));
    const dialog = sheet();
    expect(dialog.getByLabelText("항목 1 금액")).toHaveValue("60,000");
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).toHaveTextContent("나눌 금액");
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).not.toHaveTextContent("원금");
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).not.toHaveTextContent("이자");
  });

  it("이미 나눈 할부 회차는 닫힌 상태에 저장된 표시 이름을 그대로 보여준다", async () => {
    renderEdit(splitInstallment);
    expect(await screen.findByTestId("split-summary")).toHaveTextContent("이사 가전");
    expect(screen.getByTestId("split-summary")).not.toHaveTextContent("외");
  });

  it("저장 한 번으로 재분류를 먼저 저장한 뒤 이자·메모를 저장한다", async () => {
    const onSuccess = renderEdit(unsplitInstallment);
    await splitUnsplitInstallmentIntoTwo();
    // 표시 이름 기본값은 나누기 전에 고른 카테고리명이다.
    expect(screen.getByTestId("split-summary")).toHaveTextContent("식비");

    await userEvent.clear(screen.getByLabelText("이자"));
    await userEvent.type(screen.getByLabelText("이자"), "700");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(transactionApi.reclassifyInstallment).toHaveBeenCalledWith(7, {
      allocations: [
        { category_id: 1, amount: 40000 },
        { category_id: 4, amount: 20000 }
      ],
      split_display_name: "식비"
    });
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({ interest: 700 });
    expect(vi.mocked(transactionApi.reclassifyInstallment).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(transactionApi.updateTransaction).mock.invocationCallOrder[0]
    );
  });

  it("항목을 바꾸지 않고 이자만 고치면 재분류 없이 이자만 저장한다", async () => {
    const onSuccess = renderEdit(splitInstallment);
    await screen.findByTestId("split-summary");
    await userEvent.clear(screen.getByLabelText("이자"));
    await userEvent.type(screen.getByLabelText("이자"), "900");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(transactionApi.reclassifyInstallment).not.toHaveBeenCalled();
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({ interest: 900 });
  });

  it("나누기 해제 후에는 적용할 카테고리를 골라야 저장할 수 있고 allocations:null과 category_id를 보낸다", async () => {
    const onSuccess = renderEdit(splitInstallment);
    await screen.findByTestId("split-summary");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "나누기 해제" }));

    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수정 완료" })).toBeDisabled();
    await pickCategory("미용");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(transactionApi.reclassifyInstallment).toHaveBeenCalledWith(7, {
      allocations: null,
      category_id: 9
    });
  });

  it("나눈 할부에서 항목 1개로 확인하면 그 카테고리로 나눔이 해제된다", async () => {
    const onSuccess = renderEdit(splitInstallment);
    await screen.findByTestId("split-summary");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "항목 2 삭제" }));
    await userEvent.clear(sheet().getByLabelText("항목 1 금액"));
    await userEvent.type(sheet().getByLabelText("항목 1 금액"), "60000");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(transactionApi.reclassifyInstallment).toHaveBeenCalledWith(7, {
      allocations: null,
      category_id: 1
    });
  });

  it("나누지 않은 할부는 항목 1개로 확인할 수 없고 편집 창이 열린 채 안내한다", async () => {
    renderEdit(unsplitInstallment);
    await userEvent.click(await screen.findByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));

    expect(sheet().getByRole("alert")).toHaveTextContent("할부는 항목을 2개 이상으로 나눠야 합니다.");
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
  });

  it("재분류가 실패하면 이자도 저장하지 않고 오류를 보여준다", async () => {
    vi.mocked(transactionApi.reclassifyInstallment).mockRejectedValue(new Error("fail"));
    const onSuccess = renderEdit(unsplitInstallment);
    await splitUnsplitInstallmentIntoTwo();
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(transactionApi.updateTransaction).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("재분류 뒤 이자 저장이 실패하면 오류를 보여주고 완료 처리하지 않는다(재분류는 저장된 상태)", async () => {
    vi.mocked(transactionApi.updateTransaction).mockRejectedValue(new Error("fail"));
    const onSuccess = renderEdit(unsplitInstallment);
    await splitUnsplitInstallmentIntoTwo();
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(transactionApi.reclassifyInstallment).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("오프라인에서는 나누기 버튼이 없고, 항목을 바꾼 뒤 오프라인이 되면 저장할 수 없다", async () => {
    renderEdit(unsplitInstallment);
    await splitUnsplitInstallmentIntoTwo();
    act(() => usePwaStore.getState().setNetworkStatus("offline"));

    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
    expect(screen.getByText("카테고리를 나눈 결제는 온라인에서만 저장할 수 있습니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수정 완료" })).toBeDisabled();
  });

  it("카드가 아닌 지갑을 선택할 수 없다(할부는 지갑이 고정)", async () => {
    renderEdit(splitInstallment);
    await screen.findByTestId("split-summary");
    expect(await screen.findByRole("button", { name: "삼성카드" })).toBeDisabled();
  });
});
