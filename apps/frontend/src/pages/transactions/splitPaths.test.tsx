import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import TransactionDetailPage from "./detail";
import TransactionEditPage from "./edit";
import { TransactionReadOnlyRow } from "../../entities/transaction/ui/TransactionReadOnlyRow";
import { transactionApi } from "../../entities/transaction/api/transactionApi";
import { accountApi } from "../../entities/account/api/accountApi";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { iconApi } from "../../entities/icon/api/iconApi";
import { usePwaStore } from "../../pwa/state/pwa.store";
import type { TransactionDetailItem, TransactionItem } from "../../entities/transaction/model/transaction.types";

vi.mock("../../shared/hooks/useTimezone", () => ({ useTimezone: () => "Asia/Seoul" }));
vi.mock("../../entities/transaction/api/transactionApi", () => ({
  transactionApi: {
    getTransaction: vi.fn(),
    getTransfer: vi.fn(),
    deleteTransaction: vi.fn(),
    deleteTransfer: vi.fn(),
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
    convertToInstallment: vi.fn(),
    reclassifyInstallment: vi.fn()
  }
}));
vi.mock("../../entities/account/api/accountApi", () => ({ accountApi: { getAccounts: vi.fn() } }));
vi.mock("../../entities/card/api/cardApi", () => ({ cardApi: { getCards: vi.fn() } }));
vi.mock("../../entities/category/api/categoryApi", () => ({ categoryApi: { getCategories: vi.fn() } }));
vi.mock("../../entities/icon/api/iconApi", () => ({ iconApi: { getIcons: vi.fn() } }));
vi.mock("../../entities/settings/api/settingsApi", () => ({
  settingsApi: { getSettings: vi.fn().mockResolvedValue({ success: true, data: null, error: null }) }
}));
vi.mock("../../pwa/cache/cacheInvalidation", () => ({
  invalidateTransactionCaches: vi.fn().mockResolvedValue(undefined)
}));
vi.mock("../../pwa/sync/syncQueue.service", () => ({ runSyncQueue: vi.fn().mockResolvedValue(undefined) }));

const list = (items: unknown[]) => ({ success: true, data: { items }, error: null });

const baseTx: TransactionDetailItem = {
  transaction_id: 200,
  wallet_type: "CARD",
  wallet_id: 1,
  wallet_name: "삼성카드",
  wallet_deleted: false,
  category_id: 1,
  category_name: "식비",
  transaction_type: "EXPENSE",
  amount: 60000,
  memo: null,
  transaction_date: "2026-06-01",
  category_split_yn: true,
  split_display_name: "마트 장보기",
  allocations: [
    { category_id: 1, category_name: "식비", icon_id: 0, amount: 40000, item_name: "식재료", sort_order: 1 },
    { category_id: 4, category_name: "생활", icon_id: 0, amount: 20000, item_name: null, sort_order: 2 }
  ],
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z"
};

const installmentTx: TransactionDetailItem = {
  ...baseTx,
  amount: 20000,
  interest: 500,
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
  }
};

const listItem = (detail: TransactionDetailItem): TransactionItem => detail as unknown as TransactionItem;

/** 목록 화면 대역: 실제 행 컴포넌트와 같은 방식(대시보드는 state 없음, 지갑 거래내역은 editable state)으로 이동한다. */
const ListScreen = ({ tx, withState }: { tx: TransactionDetailItem; withState: boolean }) => {
  const location = useLocation();
  return (
    <div>
      <div>목록 화면</div>
      <TransactionReadOnlyRow
        tx={listItem(tx)}
        iconMap={new Map()}
        categoryIconMap={new Map()}
        {...(withState ? { state: { editable: true, returnTo: location.pathname } } : {})}
      />
    </div>
  );
};

/** 전체보기(pages/transactions/index.tsx)는 항목을 눌러 바로 /transactions/:id/edit로 이동한다. */
const AllTransactionsScreen = ({ id }: { id: number }) => {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(`/transactions/${id}/edit`)}>
      전체보기 항목
    </button>
  );
};

function renderApp(initialEntry: string, listState: "dashboard" | "wallet" | "all", tx: TransactionDetailItem) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(transactionApi.getTransaction).mockResolvedValue({ success: true, data: tx, error: null } as never);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route
            path="/dashboard"
            element={<ListScreen tx={tx} withState={listState === "wallet"} />}
          />
          <Route path="/cards/1/transactions" element={<ListScreen tx={tx} withState />} />
          <Route path="/transactions" element={<AllTransactionsScreen id={tx.transaction_id} />} />
          <Route path="/transactions/:id" element={<TransactionDetailPage />} />
          <Route path="/transactions/:id/edit" element={<TransactionEditPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const noSplitButtonsOnDetail = () => {
  expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "카테고리 나누기" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "항목 수정" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "나누기 해제" })).not.toBeInTheDocument();
};

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  usePwaStore.getState().setNetworkStatus("online");
  vi.mocked(accountApi.getAccounts).mockResolvedValue(list([]) as never);
  vi.mocked(cardApi.getCards).mockResolvedValue(
    list([{ card_id: 1, card_name: "삼성카드", icon_id: 0, use_yn: true, created_at: "", updated_at: "" }]) as never
  );
  vi.mocked(categoryApi.getCategories).mockResolvedValue(
    list([
      { category_id: 1, category_name: "식비", icon_id: 0 },
      { category_id: 4, category_name: "생활", icon_id: 0 }
    ]) as never
  );
  vi.mocked(iconApi.getIcons).mockResolvedValue(list([]) as never);
  vi.mocked(transactionApi.updateTransaction).mockResolvedValue({ success: true, data: null, error: null } as never);
  vi.mocked(transactionApi.reclassifyInstallment).mockResolvedValue({ success: true, data: null, error: null } as never);
});

describe("나눠 등록 - 진입 경로별 동작 (#461)", () => {
  it("경로1 대시보드 최근내역 → 상세: 항목을 읽기 전용으로만 보여주고 수정·나누기 버튼이 없다", async () => {
    renderApp("/dashboard", "dashboard", installmentTx);
    await userEvent.click(await screen.findByRole("button", { name: /마트 장보기/ }));

    const section = within(await screen.findByTestId("allocation-section"));
    expect(section.getByText("40,000원")).toBeInTheDocument();
    expect(screen.queryByLabelText("거래 수정")).not.toBeInTheDocument();
    noSplitButtonsOnDetail();
  });

  it("경로2 전체보기 → 항목 → 거래 수정: 나눈 일시불은 표시 이름(마트 장보기)을 그대로 보여주고 편집 창이 열린다", async () => {
    renderApp("/transactions", "all", baseTx);
    await userEvent.click(await screen.findByRole("button", { name: "전체보기 항목" }));

    expect(await screen.findByTestId("split-summary")).toHaveTextContent("마트 장보기");
    await userEvent.click(screen.getByRole("button", { name: "나누기" }));
    expect(screen.getByRole("dialog", { name: "카테고리 나누기" })).toBeInTheDocument();
    expect(screen.getByLabelText("항목 2 금액")).toHaveValue("20,000");
  });

  it("경로2 전체보기 → 항목 → 거래 수정: 나눈 할부도 표시 이름과 나누기 버튼을 보여주고 이자는 그대로 수정한다", async () => {
    renderApp("/transactions", "all", installmentTx);
    await userEvent.click(await screen.findByRole("button", { name: "전체보기 항목" }));

    expect(await screen.findByTestId("split-summary")).toHaveTextContent("마트 장보기");
    expect(screen.getByRole("button", { name: "나누기" })).toBeInTheDocument();
    expect(screen.getByLabelText("이자")).toHaveValue("500");
  });

  it("경로3 카드 거래내역 → 항목 → 상세: 상세에는 나누기 버튼이 없고, 수정 아이콘으로 수정 화면에 가면 나누기가 있다", async () => {
    renderApp("/cards/1/transactions", "wallet", installmentTx);
    await userEvent.click(await screen.findByRole("button", { name: /마트 장보기/ }));

    await screen.findByTestId("allocation-section");
    noSplitButtonsOnDetail();

    await userEvent.click(screen.getByLabelText("거래 수정"));
    expect(await screen.findByTestId("split-summary")).toHaveTextContent("마트 장보기");
    expect(screen.getByRole("button", { name: "나누기" })).toBeInTheDocument();
  });

  it("경로3 카드 거래내역 → 나누지 않은 할부 상세 → 수정: 수정 화면에서 나누기 버튼으로 나눌 수 있다", async () => {
    renderApp("/cards/1/transactions", "wallet", {
      ...installmentTx,
      category_split_yn: false,
      allocations: []
    });
    await userEvent.click(await screen.findByRole("button", { name: /식비/ }));
    await screen.findByText("상세내역");
    noSplitButtonsOnDetail();
    await userEvent.click(screen.getByLabelText("거래 수정"));

    await userEvent.click(await screen.findByRole("button", { name: "나누기" }));
    expect(screen.getByLabelText("항목 1 금액")).toHaveValue("60,000");
  });
});
