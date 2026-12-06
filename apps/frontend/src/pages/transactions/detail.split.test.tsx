import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import TransactionDetailPage from "./detail";
import { transactionApi } from "../../entities/transaction/api/transactionApi";
import { accountApi } from "../../entities/account/api/accountApi";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { iconApi } from "../../entities/icon/api/iconApi";
import { usePwaStore } from "../../pwa/state/pwa.store";
import type { TransactionDetailItem } from "../../entities/transaction/model/transaction.types";

vi.mock("../../entities/transaction/api/transactionApi", () => ({
  transactionApi: {
    getTransaction: vi.fn(),
    deleteTransaction: vi.fn(),
    getTransfer: vi.fn(),
    reclassifyInstallment: vi.fn()
  }
}));
vi.mock("../../entities/account/api/accountApi", () => ({ accountApi: { getAccounts: vi.fn() } }));
vi.mock("../../entities/card/api/cardApi", () => ({ cardApi: { getCards: vi.fn() } }));
vi.mock("../../entities/category/api/categoryApi", () => ({ categoryApi: { getCategories: vi.fn() } }));
vi.mock("../../entities/icon/api/iconApi", () => ({ iconApi: { getIcons: vi.fn() } }));

const EMPTY = { success: true, data: { items: [] }, error: null };

const splitTx: TransactionDetailItem = {
  transaction_id: 1,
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
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
  allocations: [
    { category_id: 1, category_name: "식비", icon_id: 0, amount: 40000, item_name: "식재료", sort_order: 1 },
    { category_id: 4, category_name: "생활", icon_id: 0, amount: 20000, item_name: null, sort_order: 2 }
  ]
};

const installmentTx: TransactionDetailItem = {
  ...splitTx,
  amount: 20000,
  installment_id: 7,
  installment_seq: 1,
  installment_total_count: 3,
  installment_info: {
    original_amount: 60000,
    current_total_amount: 60000,
    remaining_amount: 40000,
    installment_months: 3,
    purchase_date: "2026-06-01",
    installment_items: []
  }
};

function renderDetail() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const Wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/transactions/1"]}>
        <Routes>
          <Route path="/transactions/:id" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(<TransactionDetailPage />, { wrapper: Wrapper });
}

beforeEach(() => {
  vi.resetAllMocks();
  usePwaStore.getState().setNetworkStatus("online");
  vi.mocked(categoryApi.getCategories).mockResolvedValue(EMPTY as never);
  vi.mocked(iconApi.getIcons).mockResolvedValue(EMPTY as never);
  vi.mocked(accountApi.getAccounts).mockResolvedValue(EMPTY as never);
  vi.mocked(cardApi.getCards).mockResolvedValue(EMPTY as never);
});

describe("TransactionDetailPage - 나눠 등록 항목 (#461)", () => {
  it("나눈 결제는 표시 이름(외 N 없이)과 항목 목록·총액을 보여준다", async () => {
    vi.mocked(transactionApi.getTransaction).mockResolvedValue({ success: true, data: splitTx, error: null } as never);
    renderDetail();

    expect(await screen.findByText("마트 장보기")).toBeInTheDocument();
    expect(screen.queryByText(/외 \d/)).not.toBeInTheDocument();
    const section = within(await screen.findByTestId("allocation-section"));
    expect(section.getByText("나눈 항목 (2개)")).toBeInTheDocument();
    expect(section.getByText("식재료")).toBeInTheDocument();
    expect(section.getByText("40,000원")).toBeInTheDocument();
    expect(section.getByText("20,000원")).toBeInTheDocument();
    expect(section.getByText("결제 총액")).toBeInTheDocument();
    expect(section.getByText("60,000원")).toBeInTheDocument();
  });

  it("표시 이름이 없는 기존 나눔 데이터는 대표 카테고리명만 보여준다", async () => {
    vi.mocked(transactionApi.getTransaction).mockResolvedValue({
      success: true,
      data: { ...splitTx, split_display_name: null },
      error: null
    } as never);
    renderDetail();

    expect((await screen.findAllByText("식비")).length).toBeGreaterThan(0);
    expect(screen.queryByText("마트 장보기")).not.toBeInTheDocument();
    expect(screen.queryByText(/외 \d/)).not.toBeInTheDocument();
    expect(await screen.findByTestId("allocation-section")).toBeInTheDocument();
  });

  it("나누지 않은 결제에는 항목 영역을 표시하지 않는다", async () => {
    vi.mocked(transactionApi.getTransaction).mockResolvedValue({
      success: true,
      data: { ...splitTx, category_split_yn: false, allocations: [] },
      error: null
    } as never);
    renderDetail();

    await screen.findByText("식비");
    expect(screen.queryByTestId("allocation-section")).not.toBeInTheDocument();
  });

  it("나눈 할부 회차 상세는 항목을 읽기 전용으로 보여주고 나누기·수정 버튼이 없으며 항목에 원금 문구가 없다", async () => {
    vi.mocked(transactionApi.getTransaction).mockResolvedValue({
      success: true,
      data: installmentTx,
      error: null
    } as never);
    renderDetail();

    const section = within(await screen.findByTestId("allocation-section"));
    expect(section.getByText("40,000원")).toBeInTheDocument();
    // 할부는 총액 줄을 표시하지 않는다(일시불만 "결제 총액" 줄 유지).
    expect(section.queryByText("나눌 금액")).not.toBeInTheDocument();
    expect(section.queryByText("결제 총액")).not.toBeInTheDocument();
    expect(section.queryByText("60,000원")).not.toBeInTheDocument();
    expect(section.queryByText(/원금/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "항목 수정" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "카테고리 나누기" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "나누기 해제" })).not.toBeInTheDocument();
  });

  it("나누지 않은 할부 회차 상세에도 카테고리 나누기 버튼이 없다", async () => {
    vi.mocked(transactionApi.getTransaction).mockResolvedValue({
      success: true,
      data: { ...installmentTx, category_split_yn: false, allocations: [] },
      error: null
    } as never);
    renderDetail();

    await screen.findByText("식비");
    expect(screen.queryByRole("button", { name: "카테고리 나누기" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "나누기" })).not.toBeInTheDocument();
  });
});
