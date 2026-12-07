import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    convertToInstallment: vi.fn()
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
});

async function selectWallet(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: "지갑 선택" }));
  await userEvent.click(await screen.findByRole("button", { name }));
}

async function changeWallet(from: string, to: string) {
  await userEvent.click(await screen.findByRole("button", { name: from }));
  await userEvent.click(await screen.findByRole("button", { name: to }));
}

async function pickCategory(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: "카테고리 선택" }));
  await userEvent.click(await screen.findByRole("button", { name }));
}

function sheet() {
  return within(screen.getByRole("dialog", { name: "카테고리 나누기" }));
}

/** 시트의 두 번째 행을 추가하고 값을 채운다. */
async function fillRow(index: number, categoryLabel: string, amount: string, itemName?: string) {
  const dialog = sheet();
  await userEvent.selectOptions(dialog.getByLabelText(`항목 ${index} 카테고리`), categoryLabel);
  const amountInput = dialog.getByLabelText(`항목 ${index} 금액`);
  await userEvent.clear(amountInput);
  await userEvent.type(amountInput, amount);
  if (itemName) await userEvent.type(dialog.getByLabelText(`항목 ${index} 품목명`), itemName);
}

/** 삼성카드 + 금액 60,000 + 식비 선택 후 나누기 시트를 3개 항목(식비 32,000 / 생활 18,000 / 미용 10,000)으로 확정한다. */
async function applyThreeItemSplit() {
  await userEvent.type(screen.getByLabelText("금액"), "60000");
  await selectWallet("삼성카드");
  await pickCategory("식비");
  await userEvent.click(screen.getByRole("button", { name: "나누기" }));
  await fillRow(1, "식비", "32000", "식재료");
  await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
  await fillRow(2, "생활", "18000");
  await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
  await fillRow(3, "미용", "10000", "화장품");
  await userEvent.click(sheet().getByRole("button", { name: "확인" }));
}

describe("TransactionForm - 나누기 버튼 표시 조건 (#461)", () => {
  it("카드 지갑을 선택한 지출에서만 카테고리 행 오른쪽에 나누기 버튼을 표시한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await screen.findByRole("button", { name: "지갑 선택" });
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();

    await selectWallet("삼성카드");
    expect(screen.getByRole("button", { name: "나누기" })).toBeInTheDocument();
  });

  it("계좌(현금 등 카드가 아닌 지갑)를 선택하면 나누기 버튼을 표시하지 않는다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await selectWallet("생활통장");
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
  });

  it("카드에서 계좌로 바꾸면(나눈 입력이 없을 때) 경고 없이 버튼만 사라진다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await selectWallet("삼성카드");
    expect(screen.getByRole("button", { name: "나누기" })).toBeInTheDocument();

    await changeWallet("삼성카드", "생활통장");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
  });

  it("오프라인이면 나누기 버튼을 표시하지 않는다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await selectWallet("삼성카드");
    act(() => usePwaStore.getState().setNetworkStatus("offline"));
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
  });

  it("금액을 입력하지 않고 나누기를 누르면 시트를 열지 않고 안내한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await selectWallet("삼성카드");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(screen.queryByRole("dialog", { name: "카테고리 나누기" })).not.toBeInTheDocument();
    expect(screen.getByText("나누기 전에 금액을 먼저 입력해주세요.")).toBeInTheDocument();
  });
});

describe("TransactionForm - 나눠 등록 항목 편집 창 (#461)", () => {
  it("첫 행에 선택한 카테고리와 전체 금액을 채우고 항목 추가 시 새 행 금액은 비워 둔다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));

    const dialog = sheet();
    expect(dialog.getByLabelText("항목 1 카테고리")).toHaveValue("1");
    expect(dialog.getByLabelText("항목 1 금액")).toHaveValue("60,000");
    expect(dialog.getByTestId("split-remaining")).toHaveTextContent("남은 금액 0원");

    await userEvent.clear(dialog.getByLabelText("항목 1 금액"));
    await userEvent.type(dialog.getByLabelText("항목 1 금액"), "40000");
    expect(dialog.getByTestId("split-remaining")).toHaveTextContent("남은 금액 20,000원");

    await userEvent.click(dialog.getByRole("button", { name: "항목 추가" }));
    expect(dialog.getByLabelText("항목 2 금액")).toHaveValue("");
    expect(dialog.getByTestId("split-remaining")).toHaveTextContent("남은 금액 20,000원");
  });

  it("합계가 총액과 같을 때만 확인이 활성화되고, 초과하면 초과 금액을 표시한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));

    const dialog = sheet();
    expect(dialog.getByRole("button", { name: "확인" })).toBeEnabled();

    await userEvent.clear(dialog.getByLabelText("항목 1 금액"));
    await userEvent.type(dialog.getByLabelText("항목 1 금액"), "70000");
    expect(dialog.getByTestId("split-remaining")).toHaveTextContent("10,000원 초과");
    expect(dialog.getByRole("button", { name: "확인" })).toBeDisabled();

    await userEvent.clear(dialog.getByLabelText("항목 1 금액"));
    await userEvent.type(dialog.getByLabelText("항목 1 금액"), "50000");
    expect(dialog.getByRole("button", { name: "확인" })).toBeDisabled();
  });

  it("카테고리를 고르지 않은 행이 있으면 확인할 수 없고, 품목명은 60자까지만 입력된다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));

    const dialog = sheet();
    await userEvent.clear(dialog.getByLabelText("항목 1 금액"));
    await userEvent.type(dialog.getByLabelText("항목 1 금액"), "30000");
    await userEvent.click(dialog.getByRole("button", { name: "항목 추가" }));
    expect(dialog.getByLabelText("항목 2 카테고리")).toHaveValue("");
    expect(dialog.getByRole("button", { name: "확인" })).toBeDisabled();

    const name = dialog.getByLabelText("항목 1 품목명");
    expect(name).toHaveAttribute("maxlength", "60");
  });

  it("항목은 삭제할 수 있고 마지막 1개는 삭제할 수 없다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));

    const dialog = sheet();
    expect(dialog.getByRole("button", { name: "항목 1 삭제" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "항목 추가" }));
    await userEvent.click(dialog.getByRole("button", { name: "항목 2 삭제" }));
    expect(dialog.queryByLabelText("항목 2 카테고리")).not.toBeInTheDocument();
  });

  it("확인하면 닫힌 상태에 표시 이름(기본값: 나누기 전에 고른 카테고리명)을 그대로 표시한다(외 N 없음)", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();

    expect(screen.queryByRole("dialog", { name: "카테고리 나누기" })).not.toBeInTheDocument();
    expect(screen.getByTestId("split-summary")).toHaveTextContent("식비");
  });

  it("항목이 1개뿐인 채로 확인하면 나눈 것이 아니라 단일 카테고리 선택이 된다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.selectOptions(sheet().getByLabelText("항목 1 카테고리"), "생활");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));

    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    const payload = vi.mocked(transactionApi.createTransaction).mock.calls[0][0];
    expect(payload.category_id).toBe(4);
    expect(payload).not.toHaveProperty("allocations");
  });
});

describe("TransactionForm - 나눠 등록 저장 (#461)", () => {
  it("등록하면 allocations(카테고리·금액·품목명)를 한 번의 요청으로 전송한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));

    expect(transactionApi.createTransaction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).toMatchObject({
      wallet_type: "CARD",
      wallet_id: 1,
      amount: 60000,
      category_id: 1,
      allocations: [
        { category_id: 1, amount: 32000, item_name: "식재료" },
        { category_id: 4, amount: 18000 },
        { category_id: 9, amount: 10000, item_name: "화장품" }
      ],
      split_display_name: "식비"
    });
  });

  it("할부 개월 수와 함께 나눠 등록하면 allocations를 전송한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await userEvent.selectOptions(screen.getByLabelText("할부 개월수"), "3");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).toHaveTextContent("나눌 금액");
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).not.toHaveTextContent("원금");
    await fillRow(1, "식비", "40000");
    await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
    await fillRow(2, "생활", "20000");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));

    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).toMatchObject({
      installment: { installment_months: 3 },
      allocations: [
        { category_id: 1, amount: 40000 },
        { category_id: 4, amount: 20000 }
      ]
    });
  });

  it("나눈 뒤 금액을 바꿔 합계가 달라지면 안내하고 저장할 수 없다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();

    await userEvent.type(screen.getByLabelText("금액"), "0");
    expect(
      screen.getByText("나눈 항목 합계가 금액과 다릅니다. 나누기에서 항목을 다시 맞춰주세요.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "거래 등록" })).toBeDisabled();
    expect(transactionApi.createTransaction).not.toHaveBeenCalled();
  });

  it("고정지출 체크박스는 없고 나눈 결제는 fixed_expense_yn을 보내지 않는다(#462)", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    expect(screen.queryByRole("checkbox", { name: "고정지출" })).not.toBeInTheDocument();

    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await fillRow(1, "식비", "30000");
    await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
    await fillRow(2, "생활", "30000");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));

    expect(screen.queryByRole("checkbox", { name: "고정지출" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).not.toHaveProperty(
      "fixed_expense_yn"
    );
  });
});

describe("TransactionForm - 지갑 변경 시 나눈 입력 처리 (#461)", () => {
  it("다른 카드로 바꾸면 경고 없이 나눈 입력을 유지한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();

    await changeWallet("삼성카드", "국민카드");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("split-summary")).toHaveTextContent("식비");
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).toMatchObject({
      wallet_id: 2,
      allocations: expect.arrayContaining([{ category_id: 1, amount: 32000, item_name: "식재료" }])
    });
  });

  it("카드가 아닌 지갑으로 바꾸면 경고하고, 확인하면 지갑을 바꾸고 나눈 입력을 초기화한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();

    await changeWallet("삼성카드", "생활통장");

    const alert = screen.getByRole("alertdialog");
    expect(within(alert).getByText("지갑을 바꾸면 나눈 항목 입력이 사라집니다.")).toBeInTheDocument();
    // 확인 전에는 지갑이 바뀌지 않는다
    expect(screen.getByRole("button", { name: "삼성카드" })).toBeInTheDocument();

    await userEvent.click(within(alert).getByRole("button", { name: "확인" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "생활통장" })).toBeInTheDocument();
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
    // 카테고리도 다시 고르게 한다
    expect(screen.getByRole("button", { name: "카테고리 선택" })).toBeInTheDocument();
  });

  it("경고에서 취소하면 지갑 변경을 취소하고 나눈 입력을 유지한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();

    await changeWallet("삼성카드", "생활통장");
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "취소" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "삼성카드" })).toBeInTheDocument();
    expect(screen.getByTestId("split-summary")).toHaveTextContent("식비");
  });

  it("카드를 선택한 동안에는 수입으로 바꿀 수 없다(나눈 입력이 수입으로 넘어가지 않는다)", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplit();
    expect(screen.getByRole("button", { name: "수입" })).toBeDisabled();
    expect(screen.getByTestId("split-summary")).toHaveTextContent("식비");
  });
});

describe("TransactionForm - 저장된 나눔 거래 수정 (#461)", () => {
  const savedSplit: TransactionDetailItem = {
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
    split_display_name: "마트 장보기",
    created_at: "2026-06-15T00:00:00Z",
    updated_at: "2026-06-15T00:00:00Z",
    allocations: [
      { category_id: 1, category_name: "식비", icon_id: 0, amount: 40000, item_name: "식재료", sort_order: 1 },
      { category_id: 4, category_name: "생활", icon_id: 0, amount: 20000, item_name: null, sort_order: 2 }
    ]
  };

  function renderEdit() {
    return render(
      <TransactionForm onSuccess={vi.fn()} transactionId={100} initialData={savedSplit} />,
      { wrapper: createWrapper() }
    );
  }

  it("저장된 항목으로 시작해 닫힌 상태에 저장된 표시 이름을 표시한다", async () => {
    renderEdit();
    expect(await screen.findByTestId("split-summary")).toHaveTextContent("마트 장보기");
  });

  it("메모만 고쳐도 저장된 항목을 allocations로 함께 보낸다(전체 교체는 같은 결과)", async () => {
    renderEdit();
    await screen.findByTestId("split-summary");
    await userEvent.type(screen.getByLabelText("메모 (선택)"), "수정");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(transactionApi.updateTransaction).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({
      amount: 60000,
      category_id: 1,
      allocations: [
        { category_id: 1, amount: 40000, item_name: "식재료" },
        { category_id: 4, amount: 20000 }
      ],
      split_display_name: "마트 장보기"
    });
  });

  it("나누기 해제 후 카테고리를 고르고 저장하면 allocations:null과 category_id를 함께 보낸다", async () => {
    renderEdit();
    await screen.findByTestId("split-summary");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "나누기 해제" }));

    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수정 완료" })).toBeDisabled();
    await pickCategory("미용");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(transactionApi.updateTransaction).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({
      category_id: 9,
      allocations: null
    });
  });

  it("저장된 나눔 거래를 카드가 아닌 지갑으로 바꾸면 경고 후 allocations:null과 새 카테고리를 보낸다", async () => {
    renderEdit();
    await screen.findByTestId("split-summary");
    await changeWallet("삼성카드", "생활통장");
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "확인" }));
    await pickCategory("생활");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(transactionApi.updateTransaction).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({
      wallet_type: "ACCOUNT",
      category_id: 4,
      allocations: null
    });
  });

  it("오프라인에서는 나누기 버튼 없이 요약만 보이고 저장할 수 없다", async () => {
    renderEdit();
    await screen.findByTestId("split-summary");
    act(() => usePwaStore.getState().setNetworkStatus("offline"));

    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
    expect(screen.getByText("카테고리를 나눈 결제는 온라인에서만 저장할 수 있습니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수정 완료" })).toBeDisabled();
  });

  it("나눈 항목을 바꾼 채 할부로 전환하면 항목을 먼저 저장한 뒤 전환한다", async () => {
    vi.mocked(transactionApi.convertToInstallment).mockResolvedValue({
      success: true,
      data: null,
      error: null
    } as never);
    renderEdit();
    await screen.findByTestId("split-summary");

    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await fillRow(1, "식비", "30000");
    await userEvent.clear(sheet().getByLabelText("항목 2 금액"));
    await userEvent.type(sheet().getByLabelText("항목 2 금액"), "30000");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));
    await userEvent.selectOptions(screen.getByLabelText("할부 개월수"), "3");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(transactionApi.convertToInstallment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({
      allocations: [
        { category_id: 1, amount: 30000, item_name: "식재료" },
        { category_id: 4, amount: 30000 }
      ]
    });
  });

  it("나눈 항목을 바꾸지 않고 할부로 전환하면 항목 저장 없이 바로 전환한다(서버가 항목을 보존)", async () => {
    vi.mocked(transactionApi.convertToInstallment).mockResolvedValue({
      success: true,
      data: null,
      error: null
    } as never);
    renderEdit();
    await screen.findByTestId("split-summary");
    await userEvent.selectOptions(screen.getByLabelText("할부 개월수"), "3");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));

    await waitFor(() => expect(transactionApi.convertToInstallment).toHaveBeenCalledTimes(1));
    expect(transactionApi.updateTransaction).not.toHaveBeenCalled();
  });

  it("자동등록 거래에는 나누기 버튼이 없다", async () => {
    render(
      <TransactionForm
        onSuccess={vi.fn()}
        transactionId={101}
        initialData={{ ...savedSplit, category_split_yn: false, allocations: [], auto_registered_yn: true }}
      />,
      { wrapper: createWrapper() }
    );
    await screen.findByRole("button", { name: "수정 완료" });
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
  });
});

// 시트를 fireEvent로 직접 조작하는 경우의 안전장치: 백드롭 클릭은 닫기만 한다.
describe("TransactionForm - 항목 편집 창 닫기 (#461)", () => {
  it("닫기를 누르면 항목을 적용하지 않고 닫는다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "닫기" }));

    expect(screen.queryByRole("dialog", { name: "카테고리 나누기" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).toBeInTheDocument();
  });
});


const savedSplitWithName: TransactionDetailItem = {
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
  split_display_name: "마트 장보기",
  created_at: "2026-06-15T00:00:00Z",
  updated_at: "2026-06-15T00:00:00Z",
  allocations: [
    { category_id: 1, category_name: "식비", icon_id: 0, amount: 40000, item_name: "식재료", sort_order: 1 },
    { category_id: 4, category_name: "생활", icon_id: 0, amount: 20000, item_name: null, sort_order: 2 }
  ]
};

/** 삼성카드 + 60,000원 + 식비를 고른 뒤 3개 항목으로 나누고, 표시 이름을 name으로 바꿔(빈 문자열이면 비움) 확인한다. */
async function applyThreeItemSplitWithName(name: string) {
  await userEvent.type(screen.getByLabelText("금액"), "60000");
  await selectWallet("삼성카드");
  await pickCategory("식비");
  await userEvent.click(screen.getByRole("button", { name: "나누기" }));
  const input = sheet().getByLabelText("표시 이름");
  await userEvent.clear(input);
  if (name) await userEvent.type(input, name);
  await fillRow(1, "식비", "32000", "식재료");
  await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
  await fillRow(2, "생활", "18000");
  await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
  await fillRow(3, "미용", "10000", "화장품");
  await userEvent.click(sheet().getByRole("button", { name: "확인" }));
}

describe("TransactionForm - 표시 이름 (#461)", () => {
  it("편집 창 맨 위 표시 이름 기본값은 나누기 전에 고른 카테고리명이다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("생활");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(sheet().getByLabelText("표시 이름")).toHaveValue("생활");
  });

  it("고른 카테고리가 없으면 표시 이름 기본값은 \"카테고리\"이다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(sheet().getByLabelText("표시 이름")).toHaveValue("카테고리");
  });

  it("입력한 표시 이름이 카테고리 줄에 그대로 보이고 등록 요청에 split_display_name으로 전송된다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await userEvent.type(screen.getByLabelText("금액"), "60000");
    await selectWallet("삼성카드");
    await pickCategory("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.clear(sheet().getByLabelText("표시 이름"));
    await userEvent.type(sheet().getByLabelText("표시 이름"), "  마트 장보기 ");
    await fillRow(1, "식비", "40000");
    await userEvent.click(sheet().getByRole("button", { name: "항목 추가" }));
    await fillRow(2, "생활", "20000");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));

    expect(screen.getByTestId("split-summary")).toHaveTextContent("마트 장보기");
    expect(screen.getByTestId("split-summary")).not.toHaveTextContent("외");
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).toMatchObject({
      split_display_name: "마트 장보기"
    });
  });

  it("표시 이름을 비우고 확인하면 기본값으로 채워 저장한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplitWithName("");
    expect(screen.getByTestId("split-summary")).toHaveTextContent("식비");
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).toMatchObject({
      split_display_name: "식비"
    });
  });

  it("나누기 해제하면 표시 이름도 초기화되어 다시 나눌 때 기본값으로 시작한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplitWithName("마트 장보기");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "나누기 해제" }));
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();

    await pickCategory("생활");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(sheet().getByLabelText("표시 이름")).toHaveValue("생활");
    await userEvent.click(sheet().getByRole("button", { name: "닫기" }));
    await userEvent.click(screen.getByRole("button", { name: "거래 등록" }));
    expect(vi.mocked(transactionApi.createTransaction).mock.calls[0][0]).not.toHaveProperty(
      "split_display_name"
    );
  });

  it("다른 카드로 바꾸면 표시 이름을 유지하고, 카드가 아닌 지갑으로 바꾸면(확인) 초기화한다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} />, { wrapper: createWrapper() });
    await applyThreeItemSplitWithName("마트 장보기");
    await changeWallet("삼성카드", "국민카드");
    expect(screen.getByTestId("split-summary")).toHaveTextContent("마트 장보기");

    await changeWallet("국민카드", "생활통장");
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "확인" }));
    expect(screen.queryByTestId("split-summary")).not.toBeInTheDocument();
  });

  it("저장된 나눔 수정: 편집 창은 저장된 표시 이름으로 채우고, 이름을 바꿔 저장하면 새 이름을 보낸다", async () => {
    render(<TransactionForm onSuccess={vi.fn()} transactionId={100} initialData={savedSplitWithName} />, {
      wrapper: createWrapper()
    });
    await screen.findByTestId("split-summary");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(sheet().getByLabelText("표시 이름")).toHaveValue("마트 장보기");
    await userEvent.clear(sheet().getByLabelText("표시 이름"));
    await userEvent.type(sheet().getByLabelText("표시 이름"), "이사 장보기");
    await userEvent.click(sheet().getByRole("button", { name: "확인" }));
    expect(screen.getByTestId("split-summary")).toHaveTextContent("이사 장보기");

    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));
    await waitFor(() => expect(transactionApi.updateTransaction).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transactionApi.updateTransaction).mock.calls[0][1]).toMatchObject({
      split_display_name: "이사 장보기"
    });
  });

  it("표시 이름이 없는 기존 나눔 데이터는 대표 카테고리명만 보이고, 편집 창 기본값도 그 이름이다", async () => {
    render(
      <TransactionForm
        onSuccess={vi.fn()}
        transactionId={100}
        initialData={{ ...savedSplitWithName, split_display_name: null }}
      />,
      { wrapper: createWrapper() }
    );
    expect(await screen.findByTestId("split-summary")).toHaveTextContent("식비");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(sheet().getByLabelText("표시 이름")).toHaveValue("식비");
  });

  it("저장된 나눔의 나누기 해제는 allocations:null만 보내고 표시 이름은 보내지 않는다(서버가 삭제)", async () => {
    render(<TransactionForm onSuccess={vi.fn()} transactionId={100} initialData={savedSplitWithName} />, {
      wrapper: createWrapper()
    });
    await screen.findByTestId("split-summary");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    await userEvent.click(sheet().getByRole("button", { name: "나누기 해제" }));
    await pickCategory("미용");
    await userEvent.click(screen.getByRole("button", { name: "수정 완료" }));
    await waitFor(() => expect(transactionApi.updateTransaction).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(transactionApi.updateTransaction).mock.calls[0][1];
    expect(payload).toMatchObject({ allocations: null, category_id: 9 });
    expect(payload).not.toHaveProperty("split_display_name");
  });
});
