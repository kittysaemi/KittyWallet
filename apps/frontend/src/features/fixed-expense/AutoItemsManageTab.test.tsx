import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import {
  AUTO_ITEMS_GUIDE_TEXT,
  AUTO_ITEMS_SWITCH_TEXT,
  AutoItemsManageTab
} from "./AutoItemsManageTab";
import { fixedExpenseApi } from "../../entities/fixed-expense/api/fixedExpenseApi";
import type { AutoItemListItem } from "../../entities/fixed-expense/model/fixedExpense.types";
import { accountApi } from "../../entities/account/api/accountApi";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { iconApi } from "../../entities/icon/api/iconApi";
import { settingsApi } from "../../entities/settings/api/settingsApi";
import { usePwaStore } from "../../pwa/state/pwa.store";

vi.mock("../../entities/fixed-expense/api/fixedExpenseApi", async () => {
  const actual = await vi.importActual<typeof import("../../entities/fixed-expense/api/fixedExpenseApi")>(
    "../../entities/fixed-expense/api/fixedExpenseApi"
  );
  return {
    ...actual,
    fixedExpenseApi: {
      getAutoItems: vi.fn(),
      createAutoItem: vi.fn(),
      importAutoItems: vi.fn(),
      updateAutoItem: vi.fn(),
      changeAutoItemStatus: vi.fn(),
      removeAutoItem: vi.fn(),
      registerThisMonth: vi.fn(),
      moveScheduledDate: vi.fn(),
      getConversionCandidates: vi.fn()
    }
  };
});
vi.mock("../../entities/settings/api/settingsApi", () => ({
  settingsApi: { getSettings: vi.fn(), updateSettings: vi.fn() }
}));
vi.mock("../../entities/account/api/accountApi", () => ({ accountApi: { getAccounts: vi.fn() } }));
vi.mock("../../entities/card/api/cardApi", () => ({ cardApi: { getCards: vi.fn() } }));
vi.mock("../../entities/category/api/categoryApi", () => ({ categoryApi: { getCategories: vi.fn() } }));
vi.mock("../../entities/icon/api/iconApi", () => ({ iconApi: { getIcons: vi.fn() } }));
vi.mock("../../pwa/cache/cacheInvalidation", () => ({
  invalidateTransactionCaches: vi.fn().mockResolvedValue(undefined)
}));

const api = vi.mocked(fixedExpenseApi);
const ok = <T,>(data: T) => ({ success: true, data, error: null });
const settings = (enabled: boolean) =>
  ok({ settings: { fixed_expense_auto_enabled: enabled }, updated_at: null }) as never;

const makeItem = (overrides: Partial<AutoItemListItem> = {}): AutoItemListItem => ({
  auto_item_id: 1,
  name: "스트리밍 구독",
  card_id: 2,
  card_name: "신한카드",
  category_id: 7,
  category_name: "구독",
  amount: 17000,
  payment_day: 20,
  memo: null,
  status: "ACTIVE",
  first_target_month: "2027-01",
  source_transaction_id: null,
  pending_month: null,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
  month_status: "NOT_REGISTERED",
  scheduled_date: "2027-01-20",
  occurrence_id: null,
  origin: null,
  transaction_id: null,
  transaction_date: null,
  auto_registered_yn: false,
  is_scheduled: false,
  ...overrides
});

const list = (items: AutoItemListItem[]) => ok({ target_month: "2027-01", items });

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const Wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<AutoItemsManageTab />, { wrapper: Wrapper });
}

describe("AutoItemsManageTab (자동등록 거래 서브탭, #462)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePwaStore.getState().setNetworkStatus("online");
    vi.mocked(settingsApi.getSettings).mockResolvedValue(settings(true));
    vi.mocked(accountApi.getAccounts).mockResolvedValue(ok({ items: [] }) as never);
    vi.mocked(cardApi.getCards).mockResolvedValue(
      ok({ items: [{ card_id: 2, card_name: "신한카드", icon_id: 1, use_yn: true }] }) as never
    );
    vi.mocked(categoryApi.getCategories).mockResolvedValue(
      ok({ items: [{ category_id: 7, category_name: "구독", icon_id: 1 }] }) as never
    );
    vi.mocked(iconApi.getIcons).mockResolvedValue(ok({ items: [] }) as never);
  });

  it("목록 상단에 안내 한 줄과 이번 달 항목(이름·카드·카테고리·결제일·금액)을 보여 준다", async () => {
    api.getAutoItems.mockResolvedValue(list([makeItem()]));
    renderTab();

    expect(await screen.findByText(AUTO_ITEMS_GUIDE_TEXT)).toBeInTheDocument();
    expect(AUTO_ITEMS_GUIDE_TEXT).toBe(
      "등록한 항목은 매월 1일 00시에 거래내역에 자동으로 추가되며, 일시정지한 항목은 제외됩니다."
    );
    expect(await screen.findByText("스트리밍 구독")).toBeInTheDocument();
    expect(screen.getByText("신한카드 · 구독 · 매월 20일")).toBeInTheDocument();
    expect(screen.getByText("17,000원")).toBeInTheDocument();
    expect(screen.getByText("이번 달 등록 안 됨")).toBeInTheDocument();
  });

  it("이번 달 거래가 있으면 정상 행(자동 등록 ✔️, 등록 버튼 비활성), 없으면 등록 버튼이 활성이다", async () => {
    api.getAutoItems.mockResolvedValue(
      list([
        makeItem({
          auto_item_id: 1,
          name: "등록된 항목",
          month_status: "REGISTERED",
          occurrence_id: 5,
          transaction_id: 9,
          transaction_date: "2027-01-20",
          auto_registered_yn: true
        }),
        makeItem({ auto_item_id: 2, name: "안 된 항목" })
      ])
    );
    renderTab();

    await screen.findByText("등록된 항목");
    expect(screen.getByRole("img", { name: "자동 등록" })).toBeInTheDocument();
    expect(screen.getByText("이번 달 등록됨 (01/20)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "등록된 항목 17,000원 이번 달 등록" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "안 된 항목 17,000원 이번 달 등록" })).toBeEnabled();
  });

  it("등록 버튼을 누르면 해당 항목의 이번 달 등록 API를 호출한다", async () => {
    api.getAutoItems.mockResolvedValue(list([makeItem()]));
    api.registerThisMonth.mockResolvedValue(
      ok({
        occurrence_id: 5,
        auto_item_id: 1,
        target_month: "2027-01",
        scheduled_date: "2027-01-20",
        origin: "MANUAL",
        transaction_id: 9,
        transaction_date: "2027-01-20"
      }) as never
    );
    renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "스트리밍 구독 17,000원 이번 달 등록" }));

    expect(api.registerThisMonth).toHaveBeenCalledWith(1);
    await waitFor(() => expect(api.getAutoItems).toHaveBeenCalledTimes(2));
  });

  it("일시정지 항목은 구분 표시하고 등록 버튼은 비활성, 삭제는 활성이며 재개 버튼이 보인다", async () => {
    api.getAutoItems.mockResolvedValue(list([makeItem({ status: "PAUSED" })]));
    renderTab();

    await screen.findByText("스트리밍 구독");
    expect(screen.getByText("일시정지")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "스트리밍 구독 17,000원 이번 달 등록" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "스트리밍 구독 17,000원 삭제" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "스트리밍 구독 17,000원 재개" })).toBeEnabled();
  });

  it("등록됨·등록 안 됨 모든 행에 일시정지 버튼이 있고, 누르면 PAUSED로 바꾼다", async () => {
    api.getAutoItems.mockResolvedValue(
      list([
        makeItem({ auto_item_id: 1, name: "A", month_status: "REGISTERED", occurrence_id: 5, transaction_date: "2027-01-20" }),
        makeItem({ auto_item_id: 2, name: "B" })
      ])
    );
    api.changeAutoItemStatus.mockResolvedValue(ok(makeItem({ status: "PAUSED" })) as never);
    renderTab();

    await screen.findByText("A");
    expect(screen.getByRole("button", { name: "A 17,000원 일시정지" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "B 17,000원 일시정지" }));

    expect(api.changeAutoItemStatus).toHaveBeenCalledWith(2, "PAUSED");
  });

  it("삭제는 확인 후 REMOVED 처리 API를 호출하고 이미 생성된 거래가 남는다고 안내한다", async () => {
    api.getAutoItems.mockResolvedValue(list([makeItem()]));
    api.removeAutoItem.mockResolvedValue(ok({ auto_item_id: 1, status: "REMOVED" }) as never);
    renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "스트리밍 구독 17,000원 삭제" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/이미 등록된 거래는 그대로 남습니다/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "삭제" }));

    expect(api.removeAutoItem).toHaveBeenCalledWith(1);
  });

  it("만든 달(등록 예정) 행은 '다음 달 등록 예정' 문구와 수정·삭제 버튼만 두고 등록·일시정지·재개는 숨긴다", async () => {
    api.getAutoItems.mockResolvedValue(
      list([
        makeItem({
          auto_item_id: 1,
          name: "통신비",
          month_status: "SCHEDULED",
          pending_month: "2027-01",
          source_transaction_id: 345
        }),
        makeItem({ auto_item_id: 2, name: "지난 달에 만든 항목" })
      ])
    );
    renderTab();

    await screen.findByText("통신비");
    expect(screen.getByText("다음 달 등록 예정")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "통신비 17,000원 삭제" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "통신비 17,000원 수정" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "통신비 17,000원 이번 달 등록" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "통신비 17,000원 일시정지" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "통신비 17,000원 재개" })).not.toBeInTheDocument();
    // 지난 달에 만든 항목은 "등록 안 됨"과 활성 등록 버튼, 수정 버튼이 그대로다
    expect(screen.getByRole("button", { name: "지난 달에 만든 항목 17,000원 이번 달 등록" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "지난 달에 만든 항목 17,000원 수정" })).toBeEnabled();
  });

  it("등록 예정 행도 삭제할 수 있다", async () => {
    api.getAutoItems.mockResolvedValue(
      list([makeItem({ name: "통신비", month_status: "SCHEDULED", pending_month: "2027-01" })])
    );
    api.removeAutoItem.mockResolvedValue(ok({ auto_item_id: 1, status: "REMOVED" }) as never);
    renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "통신비 17,000원 삭제" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "삭제" }));

    expect(api.removeAutoItem).toHaveBeenCalledWith(1);
  });

  it("직접 추가: 입력 검증 후 생성 API를 호출한다", async () => {
    api.getAutoItems.mockResolvedValue(list([]));
    api.createAutoItem.mockResolvedValue(ok(makeItem()) as never);
    renderTab();

    expect(await screen.findByText("아직 등록된 자동등록 항목이 없어요.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "자동등록 항목 직접 추가" }));
    await userEvent.click(screen.getByRole("button", { name: "추가" }));
    expect(await screen.findByText("이름을 입력해주세요.")).toBeInTheDocument();
    expect(api.createAutoItem).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText("이름"), "스트리밍 구독");
    await userEvent.type(screen.getByLabelText("금액"), "17000");
    await userEvent.type(screen.getByLabelText("매월 결제일 (1~31)"), "20");
    await userEvent.click(screen.getByRole("button", { name: "카드 선택" }));
    await userEvent.click(await screen.findByRole("button", { name: "신한카드" }));
    await userEvent.click(screen.getByRole("button", { name: "카테고리 선택" }));
    await userEvent.click(await screen.findByRole("button", { name: "구독" }));
    await userEvent.click(screen.getByRole("button", { name: "추가" }));

    await waitFor(() =>
      expect(api.createAutoItem).toHaveBeenCalledWith({
        name: "스트리밍 구독",
        card_id: 2,
        category_id: 7,
        amount: 17000,
        payment_day: 20
      })
    );
  });

  it("직접 추가: 결제일이 1~31을 벗어나면 저장하지 않는다", async () => {
    api.getAutoItems.mockResolvedValue(list([]));
    renderTab();

    await screen.findByText("아직 등록된 자동등록 항목이 없어요.");
    await userEvent.click(screen.getByRole("button", { name: "자동등록 항목 직접 추가" }));
    await userEvent.type(screen.getByLabelText("매월 결제일 (1~31)"), "32");
    await userEvent.click(screen.getByRole("button", { name: "추가" }));

    expect(await screen.findByText("결제일은 1~31 사이의 숫자여야 합니다.")).toBeInTheDocument();
    expect(api.createAutoItem).not.toHaveBeenCalled();
  });

  it("이번 달 거래에서 가져오기: 후보 중 고른 거래만 가져오고, 나눠 등록된 거래는 고를 수 없다", async () => {
    api.getAutoItems.mockResolvedValue(list([]));
    api.getConversionCandidates.mockResolvedValue(
      ok({
        items: [
          {
            source_transaction_id: 101,
            card_id: 2,
            card_name: "신한카드",
            category_id: 7,
            category_name: "구독",
            amount: 17000,
            memo: "tving",
            transaction_date: "2027-01-20",
            category_split_yn: false
          },
          {
            source_transaction_id: 103,
            card_id: 2,
            card_name: "신한카드",
            category_id: 7,
            category_name: "구독",
            amount: 5000,
            memo: "나눈 결제",
            transaction_date: "2027-01-05",
            category_split_yn: true
          }
        ]
      }) as never
    );
    api.importAutoItems.mockResolvedValue(ok({ items: [makeItem()] }) as never);
    renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "이번 달 거래에서 가져오기" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByRole("checkbox", { name: "tving 17,000원" })).toBeEnabled();
    expect(within(sheet).getByRole("checkbox", { name: "나눈 결제 5,000원" })).toBeDisabled();
    expect(within(sheet).getByText(/카테고리를 하나로 정리한 뒤 가져올 수 있어요/)).toBeInTheDocument();

    await userEvent.click(within(sheet).getByRole("checkbox", { name: "tving 17,000원" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "가져오기 (1건)" }));

    expect(api.importAutoItems).toHaveBeenCalledWith({ items: [{ source_transaction_id: 101 }] });
  });

  it("오프라인이면 쓰기 버튼을 모두 비활성화하고 안내한다", async () => {
    api.getAutoItems.mockResolvedValue(list([makeItem()]));
    renderTab();
    await screen.findByText("스트리밍 구독");

    act(() => usePwaStore.getState().setNetworkStatus("offline"));

    expect(await screen.findByText(/오프라인에서는 자동등록 항목을 추가·수정·등록할 수 없어요/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "스트리밍 구독 17,000원 이번 달 등록" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "스트리밍 구독 17,000원 일시정지" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "스트리밍 구독 17,000원 삭제" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "자동등록 항목 직접 추가" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "이번 달 거래에서 가져오기" })).toBeDisabled();
  });

  it("자동화 스위치가 꺼져 있으면 화면은 보이되 비활성이고, 켜면 바로 저장한 뒤 활성화된다", async () => {
    let enabled = false;
    vi.mocked(settingsApi.getSettings).mockImplementation(async () => settings(enabled));
    vi.mocked(settingsApi.updateSettings).mockImplementation(async () => {
      enabled = true;
      return settings(true);
    });
    api.getAutoItems.mockResolvedValue(list([makeItem()]));
    renderTab();

    await screen.findByText("스트리밍 구독");
    expect(screen.getByText(AUTO_ITEMS_SWITCH_TEXT)).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: "고정지출 자동화 사용" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    const writeButtons = [
      "이번 달 거래에서 가져오기",
      "자동등록 항목 직접 추가",
      "스트리밍 구독 17,000원 수정",
      "스트리밍 구독 17,000원 삭제",
      "스트리밍 구독 17,000원 이번 달 등록",
      "스트리밍 구독 17,000원 일시정지"
    ];
    writeButtons.forEach((name) => expect(screen.getByRole("button", { name })).toBeDisabled());

    await userEvent.click(toggle);

    expect(settingsApi.updateSettings).toHaveBeenCalledWith({
      settings: { fixed_expense_auto_enabled: true }
    });
    await waitFor(() => expect(toggle).toBeChecked());
    writeButtons.forEach((name) => expect(screen.getByRole("button", { name })).toBeEnabled());
  });

  it("자동화 스위치 저장에 실패하면 이전 상태를 유지하고 오류를 보여 준다", async () => {
    vi.mocked(settingsApi.getSettings).mockResolvedValue(settings(false));
    vi.mocked(settingsApi.updateSettings).mockRejectedValue(new Error("network"));
    api.getAutoItems.mockResolvedValue(list([makeItem()]));
    renderTab();

    const toggle = await screen.findByRole("switch", { name: "고정지출 자동화 사용" });
    await waitFor(() => expect(toggle).toBeEnabled());
    await userEvent.click(toggle);

    expect(await screen.findByText("설정을 저장하지 못했습니다. 다시 시도해주세요.")).toBeInTheDocument();
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole("button", { name: "자동등록 항목 직접 추가" })).toBeDisabled();
  });
});
