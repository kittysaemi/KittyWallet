import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TransactionManageTab } from "./TransactionManageTab";

vi.mock("../favorite-transactions/FavoriteTransactionsManageTab", () => ({
  FavoriteTransactionsManageTab: () => <div>자주 쓰는 거래 화면</div>
}));
vi.mock("../fixed-expense/AutoItemsManageTab", () => ({
  AutoItemsManageTab: () => <div>자동등록 거래 화면</div>
}));

function renderTab(url: string) {
  const queryClient = new QueryClient();
  const Wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<TransactionManageTab />, { wrapper: Wrapper });
}

describe("TransactionManageTab (거래관리 서브탭, #462)", () => {
  it("기본은 '자주 쓰는 거래' 서브탭이고 '자동등록 거래' 서브탭으로 전환할 수 있다", async () => {
    renderTab("/manage?tab=transactions");

    expect(screen.getByRole("tab", { name: "자주 쓰는 거래", selected: true })).toBeInTheDocument();
    expect(screen.getByText("자주 쓰는 거래 화면")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "자동등록 거래" }));

    expect(screen.getByRole("tab", { name: "자동등록 거래", selected: true })).toBeInTheDocument();
    expect(screen.getByText("자동등록 거래 화면")).toBeInTheDocument();
    expect(screen.queryByText("자주 쓰는 거래 화면")).not.toBeInTheDocument();
  });

  it("sub=auto-items로 진입하면 자동등록 거래 서브탭을 바로 보여 준다", () => {
    renderTab("/manage?tab=transactions&sub=auto-items");

    expect(screen.getByText("자동등록 거래 화면")).toBeInTheDocument();
  });
});
