import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FIXED_EXPENSE_AUTO_ITEMS_QUERY_KEY,
  FIXED_EXPENSE_CANDIDATES_QUERY_KEY,
  fixedExpenseApi
} from "../../entities/fixed-expense/api/fixedExpenseApi";
import type { ConversionCandidate } from "../../entities/fixed-expense/model/fixedExpense.types";
import { toSupportErrorMessage } from "../../shared/api/apiError";
import { RETRY, STALE_TIME } from "../../shared/constants/queryConfig";
import { Button } from "../../shared/ui/Button";

function fmt(n: number): string {
  return n.toLocaleString("ko-KR");
}

function unavailableReason(candidate: ConversionCandidate): string | null {
  if (candidate.category_split_yn) {
    return "나눠 등록된 거래예요. 카테고리를 하나로 정리한 뒤 가져올 수 있어요.";
  }
  return null;
}

interface AutoItemImportSheetProps {
  disabled?: boolean;
  onClose: () => void;
}

/**
 * 이번 달 거래에서 가져오기(화면정의 §24). 이번 달 카드 일시불 지출 중 자동 등록되었거나 이미 가져온 거래를 뺀 후보를
 * 읽기 전용으로 보여 주고, 사용자가 고른 거래만 자동등록 항목으로 가져온다. 가져오기만으로 새 거래는 만들어지지 않는다.
 */
export const AutoItemImportSheet: React.FC<AutoItemImportSheetProps> = ({
  disabled = false,
  onClose
}) => {
  const queryClient = useQueryClient();
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  const [error, setError] = React.useState("");

  const candidatesQuery = useQuery({
    queryKey: FIXED_EXPENSE_CANDIDATES_QUERY_KEY,
    queryFn: fixedExpenseApi.getConversionCandidates,
    staleTime: STALE_TIME.REALTIME,
    refetchOnMount: "always",
    retry: RETRY.STANDARD
  });

  const importMutation = useMutation({
    mutationFn: (ids: number[]) =>
      fixedExpenseApi.importAutoItems({
        items: ids.map((source_transaction_id) => ({ source_transaction_id }))
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: FIXED_EXPENSE_AUTO_ITEMS_QUERY_KEY });
      await queryClient.invalidateQueries({ queryKey: FIXED_EXPENSE_CANDIDATES_QUERY_KEY });
      onClose();
    },
    onError: (err: unknown) => {
      setError(toSupportErrorMessage(err));
      void queryClient.invalidateQueries({ queryKey: FIXED_EXPENSE_CANDIDATES_QUERY_KEY });
    }
  });

  const items = candidatesQuery.data?.data?.items ?? [];
  const isLoading = candidatesQuery.isLoading;
  const isError =
    !isLoading && (candidatesQuery.isError || (candidatesQuery.data && !candidatesQuery.data.success));

  const toggle = (id: number) => {
    setError("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-item-import-title"
        className="flex max-h-[85vh] w-full max-w-[480px] flex-col rounded-t-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] p-5 shadow-xl sm:rounded-2xl"
      >
        <h2
          id="auto-item-import-title"
          className="mb-1 text-base font-bold text-[var(--color-text-primary)]"
        >
          이번 달 거래에서 가져오기
        </h2>
        <p className="mb-3 text-sm text-[var(--color-text-secondary)]">
          자동등록할 거래를 직접 골라주세요. 가져오기만으로 새 거래가 만들어지지는 않습니다.
        </p>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {isLoading && (
            <div className="h-20 animate-pulse rounded-xl bg-[var(--color-bg-secondary)]" aria-label="불러오는 중" />
          )}
          {isError && (
            <div className="rounded-xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] p-4">
              <p className="font-medium text-[var(--color-text-primary)]">
                가져올 거래 목록을 불러오지 못했습니다.
              </p>
              <Button
                type="button"
                variant="secondary"
                className="mt-3"
                onClick={() => void candidatesQuery.refetch()}
              >
                다시 시도
              </Button>
            </div>
          )}
          {!isLoading && !isError && items.length === 0 && (
            <p className="py-8 text-center text-sm text-[var(--color-text-secondary)]">
              이번 달 거래에 가져올 수 있는 카드 일시불 지출이 없어요.
            </p>
          )}
          {!isLoading && !isError && items.length > 0 && (
            <ul className="flex flex-col gap-2" aria-label="가져올 거래 목록">
              {items.map((candidate) => {
                const reason = unavailableReason(candidate);
                const id = candidate.source_transaction_id;
                const label = `${candidate.memo || candidate.category_name} ${fmt(candidate.amount)}원`;
                return (
                  <li key={id}>
                    <label
                      className={`flex min-h-11 items-start gap-3 rounded-xl border border-[var(--color-border-primary)] p-3 ${
                        reason ? "bg-[var(--color-bg-secondary)] opacity-70" : "cursor-pointer"
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={label}
                        checked={selected.has(id)}
                        disabled={reason !== null || importMutation.isPending || disabled}
                        onChange={() => toggle(id)}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium text-[var(--color-text-primary)]">
                            {candidate.memo || candidate.category_name}
                          </span>
                          <span className="shrink-0 text-sm font-semibold text-[var(--color-danger)]">
                            {fmt(candidate.amount)}원
                          </span>
                        </span>
                        <span className="block truncate text-xs text-[var(--color-text-secondary)]">
                          {candidate.card_name} · {candidate.category_name} ·{" "}
                          {Number(candidate.transaction_date.slice(8, 10))}일
                        </span>
                        {reason && (
                          <span className="mt-1 block text-xs text-[var(--color-text-caption)]">{reason}</span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p className="mt-3 text-sm text-[var(--color-danger)]" role="alert">
            {error}
          </p>
        )}

        <div className="mt-4 flex gap-2">
          <Button
            type="button"
            fullWidth
            disabled={selected.size === 0 || importMutation.isPending || disabled}
            onClick={() => importMutation.mutate(Array.from(selected))}
          >
            {importMutation.isPending ? "가져오는 중..." : `가져오기${selected.size > 0 ? ` (${selected.size}건)` : ""}`}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose} disabled={importMutation.isPending}>
            닫기
          </Button>
        </div>
      </div>
    </div>
  );
};
