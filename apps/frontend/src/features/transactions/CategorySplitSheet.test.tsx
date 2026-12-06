import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CategorySplitSheet } from "./CategorySplitSheet";

const options = [
  { id: 1, label: "식비" },
  { id: 4, label: "생활" }
];

function setup(overrides: Partial<React.ComponentProps<typeof CategorySplitSheet>> = {}) {
  const props = {
    totalLabel: "결제 총액",
    totalAmount: 60000,
    categoryOptions: options,
    appliedItems: null,
    firstRowCategoryId: 1,
    displayNameDefault: "식비",
    appliedDisplayName: null,
    canRelease: false,
    onConfirm: vi.fn(),
    onRelease: vi.fn(),
    onClose: vi.fn(),
    ...overrides
  };
  render(<CategorySplitSheet {...props} />);
  return props;
}

describe("CategorySplitSheet", () => {
  it("저장된 항목이 없으면 첫 행을 선택 카테고리와 전체 금액으로 채운다", () => {
    setup();
    expect(screen.getByLabelText("항목 1 카테고리")).toHaveValue("1");
    expect(screen.getByLabelText("항목 1 금액")).toHaveValue("60,000");
    expect(screen.getByText(/결제 총액 60,000원을 카테고리별로 나눕니다/)).toBeInTheDocument();
  });

  it("저장된 항목이 있으면 그대로 채우고 나누기 해제를 보여준다", async () => {
    const props = setup({
      appliedItems: [
        { categoryId: 1, amount: 40000, itemName: "식재료" },
        { categoryId: 4, amount: 20000, itemName: "" }
      ],
      canRelease: true
    });
    expect(screen.getByLabelText("항목 2 금액")).toHaveValue("20,000");
    expect(screen.getByLabelText("항목 1 품목명")).toHaveValue("식재료");
    await userEvent.click(screen.getByRole("button", { name: "나누기 해제" }));
    expect(props.onRelease).toHaveBeenCalledTimes(1);
  });

  it("합계가 총액과 같아질 때만 확인할 수 있고 확인하면 항목을 넘긴다", async () => {
    const props = setup();
    await userEvent.clear(screen.getByLabelText("항목 1 금액"));
    await userEvent.type(screen.getByLabelText("항목 1 금액"), "40000");
    expect(screen.getByRole("button", { name: "확인" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "항목 추가" }));
    await userEvent.selectOptions(screen.getByLabelText("항목 2 카테고리"), "생활");
    await userEvent.type(screen.getByLabelText("항목 2 금액"), "20000");
    await userEvent.type(screen.getByLabelText("항목 2 품목명"), " 세제 ");
    expect(screen.getByRole("button", { name: "확인" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(props.onConfirm).toHaveBeenCalledWith(
      [
        { categoryId: 1, amount: 40000, itemName: "" },
        { categoryId: 4, amount: 20000, itemName: "세제" }
      ],
      "식비"
    );
  });

  it("합계 기준 라벨과 오류 메시지를 표시한다", () => {
    setup({ totalLabel: "나눌 금액", errorMessage: "저장하지 못했습니다." });
    expect(screen.getAllByText("나눌 금액").length).toBeGreaterThan(0);
    expect(screen.getByRole("alert")).toHaveTextContent("저장하지 못했습니다.");
  });

  it("저장 중에는 확인과 해제를 막는다", () => {
    setup({ isSaving: true, canRelease: true });
    expect(screen.getByRole("button", { name: "저장 중..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "나누기 해제" })).toBeDisabled();
  });

  it("닫기 버튼으로 닫는다", async () => {
    const props = setup();
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("맨 위 표시 이름 칸은 기본값(나누기 전에 고른 카테고리명)으로 채워지고 60자까지만 입력된다", () => {
    setup({ displayNameDefault: "카테고리" });
    const input = screen.getByLabelText("표시 이름");
    expect(input).toHaveValue("카테고리");
    expect(input).toHaveAttribute("maxlength", "60");
  });

  it("이미 나눈 거래는 저장된 표시 이름으로 채운다", () => {
    setup({ appliedDisplayName: "마트 장보기" });
    expect(screen.getByLabelText("표시 이름")).toHaveValue("마트 장보기");
  });

  it("입력한 표시 이름은 앞뒤 공백을 제거해 확인으로 넘기고, 비우고 확인하면 기본값으로 채운다", async () => {
    const props = setup({ displayNameDefault: "식비" });
    const input = screen.getByLabelText("표시 이름");
    await userEvent.clear(input);
    await userEvent.type(input, "  마트 장보기  ");
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(props.onConfirm).toHaveBeenLastCalledWith(expect.anything(), "마트 장보기");

    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(props.onConfirm).toHaveBeenLastCalledWith(expect.anything(), "식비");
  });
});
