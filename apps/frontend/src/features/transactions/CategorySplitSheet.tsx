import React from "react";
import { Plus, Trash2, X } from "lucide-react";
import {
  MAX_SPLIT_DISPLAY_NAME_LENGTH,
  MAX_SPLIT_ITEM_NAME_LENGTH,
  MAX_TYPED_CATEGORY_NAME_LENGTH,
  draftRowsToItems,
  evaluateDraftRows,
  formatSplitAmount,
  itemsToDraftRows,
  nextDraftKey,
  parseSplitAmount,
  resolveSplitDisplayName,
  type SplitDraftRow,
  type SplitItem
} from "../../entities/transaction/lib/splitAllocations";
import { useNumericFieldProps } from "../../shared/hooks/useNumericFieldProps";
import { KOREAN_TEXT_INPUT_PROPS } from "../../shared/constants/inputIme";

/** 항목 카테고리 목록 맨 마지막의 `직접 입력` 선택값 */
const TYPED_CATEGORY_OPTION = "__typed__";

export function hiddenCategoryMessage(name: string): string {
  return `'${name}' 카테고리는 숨김 상태입니다. 카테고리 관리에서 표시를 켠 뒤 선택해 주세요.`;
}

export interface SplitCategoryOption {
  id: number;
  label: string;
}

interface CategorySplitSheetProps {
  /** "결제 총액"(일시불) 또는 "나눌 금액"(할부, 합계 기준은 최초 원금). 항목 합계가 이 금액과 같아야 확인할 수 있다. */
  totalLabel: string;
  totalAmount: number;
  categoryOptions: SplitCategoryOption[];
  /** 이미 나눈 항목. 없으면 firstRowCategoryId와 전체 금액으로 첫 행을 채운다(화면정의: 첫 행 기본값). */
  appliedItems: SplitItem[] | null;
  firstRowCategoryId: number;
  /** 단일 카테고리로 직접 입력해 둔 이름이 있으면 첫 행을 `직접 입력`으로 연다. */
  firstRowNewName?: string;
  /** 숨김 카테고리 이름. 직접 입력한 이름이 여기에 있으면 확인을 막는다. */
  hiddenCategoryNames?: string[];
  /** 표시 이름 기본값: 나누기 버튼을 누르기 전에 선택한 카테고리 이름(없었으면 "카테고리"). 비우고 확인하면 이 값으로 채운다. */
  displayNameDefault: string;
  /** 이미 나눈 거래의 저장된(또는 입력한) 표시 이름. 없으면 기본값으로 채운다. */
  appliedDisplayName: string | null;
  /** 이미 나눈 결제이면 "나누기 해제"를 보여준다. */
  canRelease: boolean;
  isSaving?: boolean;
  errorMessage?: string;
  onConfirm: (items: SplitItem[], displayName: string) => void;
  onRelease: () => void;
  onClose: () => void;
}

/**
 * 카드 결제 나눠 등록 항목 편집 창(#461, UI 확정 B안). 카테고리 행의 `나누기` 버튼으로 아래에서 열린다.
 * 행: 카테고리·금액·품목명(선택, 최대 60자). 항목 추가·삭제, 남은 금액 표시,
 * 합계가 총액과 같을 때만 `확인`이 활성화된다.
 */
export const CategorySplitSheet: React.FC<CategorySplitSheetProps> = ({
  totalLabel,
  totalAmount,
  categoryOptions,
  appliedItems,
  firstRowCategoryId,
  firstRowNewName,
  hiddenCategoryNames = [],
  displayNameDefault,
  appliedDisplayName,
  canRelease,
  isSaving = false,
  errorMessage,
  onConfirm,
  onRelease,
  onClose
}) => {
  const numericFieldProps = useNumericFieldProps();
  const [rows, setRows] = React.useState<SplitDraftRow[]>(() =>
    appliedItems && appliedItems.length > 0
      ? itemsToDraftRows(appliedItems)
      : [
          {
            key: nextDraftKey(),
            categoryId: firstRowNewName === undefined ? firstRowCategoryId : 0,
            ...(firstRowNewName === undefined ? {} : { newName: firstRowNewName }),
            amountStr: formatSplitAmount(totalAmount),
            itemName: ""
          }
        ]
  );

  const [displayName, setDisplayName] = React.useState<string>(
    () => appliedDisplayName ?? displayNameDefault
  );

  const status = evaluateDraftRows(rows, totalAmount);
  const [nameError, setNameError] = React.useState("");

  function handleConfirm() {
    const hidden = rows
      .map((row) => row.newName?.trim())
      .find((name) => !!name && hiddenCategoryNames.includes(name));
    if (hidden) {
      setNameError(hiddenCategoryMessage(hidden));
      return;
    }
    onConfirm(draftRowsToItems(rows), resolveSplitDisplayName(displayName, displayNameDefault));
  }

  function updateRow(key: string, patch: Partial<SplitDraftRow>) {
    setNameError("");
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function addRow() {
    // 새 행의 금액은 비워 둔다(사용자가 직접 입력). 남은 금액은 하단에 표시만 한다.
    setRows((current) => [
      ...current,
      { key: nextDraftKey(), categoryId: 0, amountStr: "", itemName: "" }
    ]);
  }

  function removeRow(key: string) {
    setRows((current) => (current.length > 1 ? current.filter((row) => row.key !== key) : current));
  }

  const remainingText =
    status.remaining === 0
      ? "남은 금액 0원"
      : status.remaining > 0
        ? `남은 금액 ${status.remaining.toLocaleString("ko-KR")}원`
        : `${(-status.remaining).toLocaleString("ko-KR")}원 초과`;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:px-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-split-title"
        className="flex max-h-[88dvh] w-full max-w-[480px] flex-col rounded-t-3xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] shadow-[0_4px_16px_var(--color-card-shadow)] sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3 p-5 pb-3">
          <div>
            <h2 id="category-split-title" className="text-lg font-bold text-[var(--color-text-primary)]">
              카테고리 나누기
            </h2>
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
              {totalLabel} {totalAmount.toLocaleString("ko-KR")}원을 카테고리별로 나눕니다.
            </p>
          </div>
          <button
            type="button"
            aria-label="닫기"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)]"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          {/* 표시 이름(#461): 카테고리 행·상세·목록·검색에 그대로 표시된다. 비우고 확인하면 기본값으로 채운다. */}
          <div className="mb-3 flex flex-col gap-1">
            <label
              htmlFor="split-display-name"
              className="text-sm font-medium text-[var(--color-text-secondary)]"
            >
              표시 이름
            </label>
            <input
              id="split-display-name"
              type="text"
              placeholder={displayNameDefault}
              maxLength={MAX_SPLIT_DISPLAY_NAME_LENGTH}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoComplete="off"
              className="min-h-11 w-full rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
              {...KOREAN_TEXT_INPUT_PROPS}
            />
          </div>
          <ul className="flex flex-col gap-3" aria-label="나눈 항목 목록">
            {rows.map((row, index) => (
              <li
                key={row.key}
                className="rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] p-3"
              >
                <div className="flex items-center gap-2">
                  <select
                    aria-label={`항목 ${index + 1} 카테고리`}
                    value={row.newName === undefined ? row.categoryId || "" : TYPED_CATEGORY_OPTION}
                    onChange={(event) =>
                      updateRow(
                        row.key,
                        event.target.value === TYPED_CATEGORY_OPTION
                          ? { categoryId: 0, newName: row.newName ?? "" }
                          : { categoryId: Number(event.target.value) || 0, newName: undefined }
                      )
                    }
                    className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
                  >
                    <option value="">카테고리 선택</option>
                    {categoryOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                    <option value={TYPED_CATEGORY_OPTION}>직접 입력</option>
                  </select>
                  <input
                    type="text"
                    aria-label={`항목 ${index + 1} 금액`}
                    placeholder="금액"
                    value={row.amountStr}
                    onChange={(event) =>
                      updateRow(row.key, {
                        amountStr: formatSplitAmount(parseSplitAmount(event.target.value))
                      })
                    }
                    onKeyDown={(event) => {
                      if (event.key === "." || event.key === ",") event.preventDefault();
                    }}
                    className="min-h-11 w-28 shrink-0 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 text-right text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
                    {...numericFieldProps}
                  />
                  <button
                    type="button"
                    aria-label={`항목 ${index + 1} 삭제`}
                    disabled={rows.length <= 1}
                    onClick={() => removeRow(row.key)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--color-danger)] transition hover:bg-[var(--color-danger-soft)] disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                </div>
                {row.newName !== undefined && (
                  <input
                    type="text"
                    aria-label={`항목 ${index + 1} 카테고리명`}
                    placeholder={`카테고리명 (최대 ${MAX_TYPED_CATEGORY_NAME_LENGTH}자)`}
                    maxLength={MAX_TYPED_CATEGORY_NAME_LENGTH}
                    value={row.newName}
                    onChange={(event) => updateRow(row.key, { newName: event.target.value })}
                    autoComplete="off"
                    autoFocus={row.newName === ""}
                    className="mt-2 min-h-11 w-full rounded-xl border border-[var(--color-primary)] bg-[var(--color-bg-input)] px-3 text-sm text-[var(--color-text-primary)] focus:outline-none"
                    {...KOREAN_TEXT_INPUT_PROPS}
                  />
                )}
                <input
                  type="text"
                  aria-label={`항목 ${index + 1} 품목명`}
                  placeholder="품목명 (선택)"
                  maxLength={MAX_SPLIT_ITEM_NAME_LENGTH}
                  value={row.itemName}
                  onChange={(event) => updateRow(row.key, { itemName: event.target.value })}
                  autoComplete="off"
                  className="mt-2 min-h-11 w-full rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
                  {...KOREAN_TEXT_INPUT_PROPS}
                />
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={addRow}
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--color-border-primary)] text-sm font-medium text-[var(--color-text-secondary)] transition hover:bg-[var(--color-bg-secondary)]"
          >
            <Plus size={16} aria-hidden="true" />
            항목 추가
          </button>

          <div className="mt-4 rounded-2xl bg-[var(--color-bg-secondary)] px-4 py-3 text-sm" aria-live="polite">
            <div className="flex justify-between text-[var(--color-text-secondary)]">
              <span>{totalLabel}</span>
              <span>{totalAmount.toLocaleString("ko-KR")}원</span>
            </div>
            <div className="mt-1 flex justify-between text-[var(--color-text-secondary)]">
              <span>항목 합계</span>
              <span>{status.sum.toLocaleString("ko-KR")}원</span>
            </div>
            <div
              className={`mt-1 flex justify-between font-semibold ${
                status.remaining === 0 ? "text-[var(--color-text-primary)]" : "text-[var(--color-danger)]"
              }`}
            >
              <span>{status.remaining < 0 ? "초과" : "남은 금액"}</span>
              <span data-testid="split-remaining">{remainingText}</span>
            </div>
          </div>

          {nameError && (
            <p
              role="alert"
              className="mt-3 rounded-xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)]"
            >
              {nameError}
            </p>
          )}

          {errorMessage && (
            <p
              role="alert"
              className="mt-3 rounded-xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)]"
            >
              {errorMessage}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          <button
            type="button"
            disabled={!status.canConfirm || isSaving}
            onClick={handleConfirm}
            className="min-h-11 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSaving ? "저장 중..." : "확인"}
          </button>
          {canRelease && (
            <button
              type="button"
              disabled={isSaving}
              onClick={onRelease}
              className="min-h-11 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] px-4 text-sm font-medium text-[var(--color-text-secondary)] transition hover:bg-[var(--color-primary-soft)] disabled:opacity-50"
            >
              나누기 해제
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
