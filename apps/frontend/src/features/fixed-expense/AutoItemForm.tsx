import React from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { sortCategoriesByName } from "../../entities/category/lib/sortCategories";
import { iconApi } from "../../entities/icon/api/iconApi";
import type { IconItem } from "../../entities/icon/model/icon.types";
import type {
  AutoItem,
  CreateAutoItemRequest
} from "../../entities/fixed-expense/model/fixedExpense.types";
import { KOREAN_TEXT_INPUT_PROPS } from "../../shared/constants/inputIme";
import { STALE_TIME } from "../../shared/constants/queryConfig";
import { useNumericFieldProps } from "../../shared/hooks/useNumericFieldProps";
import { Button } from "../../shared/ui/Button";
import { IconDropdown, type DropdownOption } from "../../shared/ui/IconDropdown";
import { Input } from "../../shared/ui/Input";

// 서버 정책(거래정책.md 10.2)과 같은 기준: 이름 1~50자, 금액 1원 이상, 결제일 1~31, 메모 200자 이하.
const schema = z.object({
  name: z.string().trim().min(1, "이름을 입력해주세요.").max(50, "이름은 50자 이하여야 합니다."),
  card_id: z.number().min(1, "카드를 선택해주세요."),
  category_id: z.number().min(1, "카테고리를 선택해주세요."),
  amount: z
    .number({ invalid_type_error: "금액을 입력해주세요." })
    .min(1, "금액은 1원 이상이어야 합니다."),
  payment_day: z
    .number({ invalid_type_error: "결제일을 입력해주세요." })
    .int("결제일은 1~31 사이의 숫자여야 합니다.")
    .min(1, "결제일은 1~31 사이의 숫자여야 합니다.")
    .max(31, "결제일은 1~31 사이의 숫자여야 합니다."),
  memo: z.string().max(200, "메모는 200자 이하여야 합니다.").optional()
});

interface AutoItemFormProps {
  initialData?: AutoItem;
  isSaving: boolean;
  disabled?: boolean;
  apiError?: string;
  onSubmit: (data: CreateAutoItemRequest) => void;
  onCancel: () => void;
}

/** 자동등록 항목 직접 추가·수정 폼(화면정의 §24). 카드 일시불 지출만 대상이라 카드와 단일 카테고리만 고른다. */
export const AutoItemForm: React.FC<AutoItemFormProps> = ({
  initialData,
  isSaving,
  disabled = false,
  apiError,
  onSubmit,
  onCancel
}) => {
  const numericFieldProps = useNumericFieldProps();
  const [name, setName] = React.useState(initialData?.name ?? "");
  const [cardId, setCardId] = React.useState(initialData?.card_id ?? 0);
  const [categoryId, setCategoryId] = React.useState(initialData?.category_id ?? 0);
  const [amountStr, setAmountStr] = React.useState(
    initialData ? initialData.amount.toLocaleString("ko-KR") : ""
  );
  const [paymentDayStr, setPaymentDayStr] = React.useState(
    initialData ? String(initialData.payment_day) : ""
  );
  const [memo, setMemo] = React.useState(initialData?.memo ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const cardsQuery = useQuery({
    queryKey: ["cards"],
    queryFn: () => cardApi.getCards(),
    staleTime: STALE_TIME.MINUTE
  });
  const categoriesQuery = useQuery({
    queryKey: ["categories", "active"],
    queryFn: () => categoryApi.getCategories(true),
    staleTime: STALE_TIME.MEDIUM
  });
  const iconsQuery = useQuery({
    queryKey: ["icons", "select"],
    queryFn: () => iconApi.getIcons(true),
    staleTime: STALE_TIME.LONG
  });

  const iconMap = React.useMemo(() => {
    const map = new Map<number, IconItem>();
    iconsQuery.data?.data?.items.forEach((icon) => map.set(icon.icon_id, icon));
    return map;
  }, [iconsQuery.data]);

  // 선택 목록은 거래 등록 화면 기준과 같다: 사용 중인 카드, 표시 중인 카테고리.
  const cardOptions: DropdownOption[] = React.useMemo(
    () =>
      (cardsQuery.data?.data?.items ?? [])
        .filter((c) => c.use_yn)
        .map((c) => ({ id: c.card_id, label: c.card_name, iconId: c.icon_id })),
    [cardsQuery.data]
  );
  const categoryOptions: DropdownOption[] = React.useMemo(
    () =>
      sortCategoriesByName(categoriesQuery.data?.data?.items ?? []).map((cat) => ({
        id: cat.category_id,
        label: cat.category_name,
        iconId: cat.icon_id
      })),
    [categoriesQuery.data]
  );

  const isOptionsLoading = cardsQuery.isLoading || categoriesQuery.isLoading;
  const cardSelectable = cardOptions.some((o) => o.id === cardId);
  const categorySelectable = categoryOptions.some((o) => o.id === categoryId);
  const isBusy = isSaving || disabled;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = schema.safeParse({
      name,
      card_id: cardSelectable ? cardId : 0,
      category_id: categorySelectable ? categoryId : 0,
      amount: amountStr ? parseInt(amountStr.replace(/,/g, ""), 10) : NaN,
      payment_day: paymentDayStr ? parseInt(paymentDayStr, 10) : NaN,
      memo: memo || undefined
    });
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      parsed.error.errors.forEach((err) => {
        const key = err.path[0] as string;
        if (!fieldErrors[key]) fieldErrors[key] = err.message;
      });
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    onSubmit(parsed.data);
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-4"
      aria-label="자동등록 항목 입력"
    >
      <Input
        label="이름"
        name="auto_item_name"
        type="text"
        placeholder="예: 스트리밍 구독"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setErrors((err) => ({ ...err, name: "" }));
        }}
        error={errors.name}
        disabled={isBusy}
        maxLength={50}
        autoComplete="off"
        {...KOREAN_TEXT_INPUT_PROPS}
      />

      <Input
        label="금액"
        name="auto_item_amount"
        type="text"
        placeholder="0"
        value={amountStr}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^0-9]/g, "");
          setAmountStr(raw ? parseInt(raw, 10).toLocaleString("ko-KR") : "");
          setErrors((err) => ({ ...err, amount: "" }));
        }}
        onKeyDown={(e) => {
          if (e.key === "." || e.key === ",") e.preventDefault();
        }}
        error={errors.amount}
        disabled={isBusy}
        {...numericFieldProps}
      />

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-text-secondary)]">카드</p>
        <IconDropdown
          options={cardOptions}
          value={cardSelectable ? cardId : undefined}
          placeholder={isOptionsLoading ? "불러오는 중..." : "카드 선택"}
          onChange={(opt) => {
            setCardId(Number(opt.id));
            setErrors((err) => ({ ...err, card_id: "" }));
          }}
          error={errors.card_id}
          iconMap={iconMap}
          disabled={isBusy || isOptionsLoading}
        />
        {initialData && cardId > 0 && !isOptionsLoading && !cardSelectable && (
          <p className="text-xs text-[var(--color-danger)]">
            {initialData.card_name}은(는) 사용할 수 없습니다. 카드를 다시 선택해주세요.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-text-secondary)]">카테고리</p>
        <IconDropdown
          options={categoryOptions}
          value={categorySelectable ? categoryId : undefined}
          placeholder={categoriesQuery.isLoading ? "불러오는 중..." : "카테고리 선택"}
          onChange={(opt) => {
            setCategoryId(Number(opt.id));
            setErrors((err) => ({ ...err, category_id: "" }));
          }}
          error={errors.category_id}
          iconMap={iconMap}
          disabled={isBusy || categoriesQuery.isLoading}
        />
        {initialData && categoryId > 0 && !categoriesQuery.isLoading && !categorySelectable && (
          <p className="text-xs text-[var(--color-danger)]">
            {initialData.category_name} 카테고리는 숨김 상태입니다. 카테고리를 다시 선택해주세요.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <Input
          label="매월 결제일 (1~31)"
          name="auto_item_payment_day"
          type="text"
          placeholder="예: 20"
          value={paymentDayStr}
          onChange={(e) => {
            setPaymentDayStr(e.target.value.replace(/[^0-9]/g, "").slice(0, 2));
            setErrors((err) => ({ ...err, payment_day: "" }));
          }}
          error={errors.payment_day}
          disabled={isBusy}
          {...numericFieldProps}
        />
        <p className="text-xs text-[var(--color-text-caption)]">
          그 달에 없는 날짜는 말일로 등록됩니다. 바꾼 결제일은 이후 등록되는 거래부터 적용됩니다.
        </p>
      </div>

      <Input
        label="메모 (선택)"
        name="auto_item_memo"
        type="text"
        placeholder="메모를 입력해주세요."
        value={memo}
        onChange={(e) => setMemo(e.target.value)}
        error={errors.memo}
        disabled={isBusy}
        maxLength={200}
        autoComplete="off"
        {...KOREAN_TEXT_INPUT_PROPS}
      />

      {apiError && (
        <div
          className="rounded-xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-4 py-3 text-sm text-[var(--color-danger)]"
          role="alert"
        >
          {apiError}
        </div>
      )}

      <div className="flex gap-2">
        <Button type="submit" fullWidth isLoading={isSaving} disabled={isBusy}>
          {initialData ? "수정 완료" : "추가"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={isSaving}>
          취소
        </Button>
      </div>
    </form>
  );
};
