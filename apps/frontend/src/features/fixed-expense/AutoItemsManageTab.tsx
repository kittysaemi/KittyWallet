import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Pencil, Play, Plus, X } from "lucide-react";
import {
  FIXED_EXPENSE_AUTO_ITEMS_QUERY_KEY,
  fixedExpenseApi
} from "../../entities/fixed-expense/api/fixedExpenseApi";
import type {
  AutoItemListItem,
  CreateAutoItemRequest
} from "../../entities/fixed-expense/model/fixedExpense.types";
import { settingsApi } from "../../entities/settings/api/settingsApi";
import { normalizeAppSettings } from "../../entities/settings/model/theme";
import { invalidateTransactionRelatedQueries } from "../../entities/transaction/lib/invalidateTransactionQueries";
import { invalidateTransactionCaches } from "../../pwa/cache/cacheInvalidation";
import { usePwaStore } from "../../pwa/state/pwa.store";
import { toSupportErrorMessage } from "../../shared/api/apiError";
import { RETRY, STALE_TIME } from "../../shared/constants/queryConfig";
import { Button } from "../../shared/ui/Button";
import { AutoItemForm } from "./AutoItemForm";
import { AutoItemImportSheet } from "./AutoItemImportSheet";

const cardClass =
  "rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] shadow-[0_4px_16px_var(--color-card-shadow)]";

/** 자동화 스위치 설명(화면정의 §24, 초안 문구·컨펌 필요). */
export const AUTO_ITEMS_SWITCH_TEXT = "켜면 아래 항목이 매월 1일 00시에 자동으로 등록됩니다.";

/** 목록 화면 상단 안내(화면정의 §24, 초안 문구·컨펌 필요). */
export const AUTO_ITEMS_GUIDE_TEXT =
  "등록한 항목은 매월 1일 00시에 거래내역에 자동으로 추가되며, 일시정지한 항목은 제외됩니다.";

type FormTarget = { type: "create" } | { type: "edit"; item: AutoItemListItem } | null;

function fmt(n: number): string {
  return n.toLocaleString("ko-KR");
}

function itemLabel(item: AutoItemListItem): string {
  return `${item.name} ${fmt(item.amount)}원`;
}

const iconButtonClass =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--color-text-secondary)] transition hover:bg-[var(--color-bg-secondary)] disabled:cursor-not-allowed disabled:opacity-40";

/** 관리 화면 "거래관리" 탭의 "자동등록 거래" 서브탭(화면정의 §24). 이번 달만 다루며 쓰기는 온라인에서만 가능하다. */
export const AutoItemsManageTab: React.FC = () => {
  const queryClient = useQueryClient();
  const isOffline = usePwaStore((state) => state.networkStatus) === "offline";
  const [formTarget, setFormTarget] = React.useState<FormTarget>(null);
  const [formError, setFormError] = React.useState("");
  const [rowError, setRowError] = React.useState<{ id: number; message: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<AutoItemListItem | null>(null);
  const [deleteError, setDeleteError] = React.useState("");
  const [importOpen, setImportOpen] = React.useState(false);
  const [pendingId, setPendingId] = React.useState<number | null>(null);

  const listQuery = useQuery({
    queryKey: FIXED_EXPENSE_AUTO_ITEMS_QUERY_KEY,
    queryFn: fixedExpenseApi.getAutoItems,
    staleTime: STALE_TIME.REALTIME,
    refetchOnMount: "always",
    retry: isOffline ? false : RETRY.AGGRESSIVE
  });

  // 자동화 스위치(fixed_expense_auto_enabled). 표시는 서버에 저장된 값만 따르며(낙관적 갱신 없음),
  // 불러오지 못했거나 꺼져 있으면 아래 화면은 보이되 조작할 수 없다.
  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: settingsApi.getSettings
  });
  const settingsLoaded = Boolean(settingsQuery.data?.success && settingsQuery.data.data);
  const autoEnabled =
    settingsLoaded &&
    normalizeAppSettings(settingsQuery.data?.data?.settings).fixed_expense_auto_enabled;
  const settingsFailed =
    !settingsQuery.isLoading &&
    !settingsLoaded &&
    (settingsQuery.isError || Boolean(settingsQuery.data && !settingsQuery.data.success));
  const locked = isOffline || !autoEnabled;

  const switchMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const res = await settingsApi.updateSettings({
        settings: { fixed_expense_auto_enabled: enabled }
      });
      if (!res.success) throw new Error("settings update failed");
      return res;
    },
    onSuccess: (res, enabled) => {
      if (!enabled) {
        closeForm();
        setDeleteTarget(null);
        setImportOpen(false);
      }
      queryClient.setQueryData(["settings"], res);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["settings"] })
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: FIXED_EXPENSE_AUTO_ITEMS_QUERY_KEY });

  const closeForm = () => {
    setFormTarget(null);
    setFormError("");
  };

  const saveMutation = useMutation({
    mutationFn: ({ id, data }: { id?: number; data: CreateAutoItemRequest }) =>
      id === undefined
        ? fixedExpenseApi.createAutoItem(data)
        : fixedExpenseApi.updateAutoItem(id, data),
    onSuccess: async () => {
      closeForm();
      await refresh();
    },
    onError: (error: unknown) => {
      setFormError(toSupportErrorMessage(error));
      void refresh();
    }
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "ACTIVE" | "PAUSED" }) =>
      fixedExpenseApi.changeAutoItemStatus(id, status),
    onMutate: ({ id }) => {
      setPendingId(id);
      setRowError(null);
    },
    onSuccess: () => refresh(),
    onError: (error: unknown, { id }) => {
      setRowError({ id, message: toSupportErrorMessage(error) });
      void refresh();
    },
    onSettled: () => setPendingId(null)
  });

  // 등록 버튼: 이번 달 거래 한 건을 원래 결제일로 만든다. 거래 목록·대시보드·통계도 새로 읽는다.
  const registerMutation = useMutation({
    mutationFn: (id: number) => fixedExpenseApi.registerThisMonth(id),
    onMutate: (id) => {
      setPendingId(id);
      setRowError(null);
    },
    onSuccess: async () => {
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      await refresh();
    },
    onError: (error: unknown, id) => {
      setRowError({ id, message: toSupportErrorMessage(error) });
      void refresh();
    },
    onSettled: () => setPendingId(null)
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => fixedExpenseApi.removeAutoItem(id),
    onSuccess: async () => {
      setDeleteTarget(null);
      setDeleteError("");
      await refresh();
    },
    onError: (error: unknown) => {
      setDeleteError(toSupportErrorMessage(error));
      void refresh();
    }
  });

  const items = listQuery.data?.data?.items ?? [];
  const isLoading = listQuery.isLoading;
  const isError = !isLoading && (listQuery.isError || (listQuery.data && !listQuery.data.success));
  const isPending =
    saveMutation.isPending ||
    statusMutation.isPending ||
    registerMutation.isPending ||
    deleteMutation.isPending;

  const renderForm = (initialData?: AutoItemListItem) => (
    <div className={`${cardClass} p-4`}>
      <AutoItemForm
        key={initialData?.auto_item_id ?? "new"}
        initialData={initialData}
        isSaving={saveMutation.isPending}
        disabled={locked}
        apiError={formError}
        onSubmit={(data) => saveMutation.mutate({ id: initialData?.auto_item_id, data })}
        onCancel={closeForm}
      />
    </div>
  );

  return (
    <>
      <div className="flex flex-col gap-4">
        <div className={`${cardClass} p-4`}>
          <label className="flex min-h-11 items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-semibold text-[var(--color-text-primary)]">
                고정지출 자동화
              </span>
              <span className="block text-xs text-[var(--color-text-secondary)]">
                {AUTO_ITEMS_SWITCH_TEXT}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label="고정지출 자동화 사용"
              checked={autoEnabled}
              disabled={!settingsLoaded || isOffline || switchMutation.isPending}
              onChange={(e) => switchMutation.mutate(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-[var(--color-primary)]"
            />
          </label>
          {switchMutation.isPending && (
            <p className="mt-2 text-xs text-[var(--color-text-secondary)]">저장 중...</p>
          )}
          {switchMutation.isError && (
            <p className="mt-2 text-sm text-[var(--color-danger)]" role="alert">
              설정을 저장하지 못했습니다. 다시 시도해주세요.
            </p>
          )}
          {settingsFailed && (
            <div className="mt-2">
              <p className="text-sm text-[var(--color-danger)]" role="alert">
                자동화 설정을 불러오지 못했습니다.
              </p>
              <Button
                type="button"
                variant="secondary"
                className="mt-2"
                onClick={() => void settingsQuery.refetch()}
              >
                다시 시도
              </Button>
            </div>
          )}
        </div>

        <div
          className={`flex flex-col gap-4 ${autoEnabled ? "" : "opacity-60"}`}
          data-testid="auto-items-content"
        >
        <p className="rounded-xl bg-[var(--color-bg-secondary)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
          {AUTO_ITEMS_GUIDE_TEXT}
        </p>

        <header className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={locked || isPending}
            onClick={() => setImportOpen(true)}
          >
            이번 달 거래에서 가져오기
          </Button>
          <button
            type="button"
            aria-label="자동등록 항목 직접 추가"
            disabled={locked || isPending}
            onClick={() => {
              setFormError("");
              setFormTarget((prev) => (prev?.type === "create" ? null : { type: "create" }));
            }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--color-primary)] text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        </header>

        {isOffline && (
          <div className="rounded-2xl border border-[var(--color-border-primary)] bg-[#FFF8E8] px-4 py-3">
            <p className="text-sm text-[var(--color-text-secondary)]">
              오프라인에서는 자동등록 항목을 추가·수정·등록할 수 없어요. 마지막으로 불러온 목록만 볼 수 있어요.
            </p>
          </div>
        )}

        {formTarget?.type === "create" && renderForm()}

        {isLoading && <div className={`${cardClass} h-20 animate-pulse`} aria-label="불러오는 중" />}

        {isError && (
          <div className="rounded-2xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] p-4">
            <p className="font-medium text-[var(--color-text-primary)]">
              자동등록 항목 목록을 불러오지 못했습니다.
            </p>
            <Button
              type="button"
              variant="secondary"
              className="mt-3"
              onClick={() => void listQuery.refetch()}
            >
              다시 시도
            </Button>
          </div>
        )}

        {!isLoading && !isError && items.length === 0 && formTarget?.type !== "create" && (
          <div className={`${cardClass} flex flex-col items-center px-6 py-12 text-center`}>
            <span className="text-5xl">🐾</span>
            <p className="mt-4 font-semibold text-[var(--color-text-primary)]">
              아직 등록된 자동등록 항목이 없어요.
            </p>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
              이번 달 거래에서 가져오거나 직접 추가해 보세요.
            </p>
          </div>
        )}

        {!isLoading && !isError && items.length > 0 && (
          <>
            <p className="text-xs text-[var(--color-text-caption)]">
              {listQuery.data?.data?.target_month.replace("-", "년 ")}월 기준
            </p>
            <ul className="flex flex-col gap-3" aria-label="자동등록 항목 목록">
              {items.map((item) => {
                if (
                  formTarget?.type === "edit" &&
                  formTarget.item.auto_item_id === item.auto_item_id
                ) {
                  return <li key={item.auto_item_id}>{renderForm(item)}</li>;
                }
                const paused = item.status === "PAUSED";
                const registered = item.month_status === "REGISTERED";
                // 만든 달의 등록 예정 행(가져오기·직접 추가 공통): 수정·삭제 버튼만 둔다(화면정의 등록 예정 행, 거래정책.md 10.4).
                const scheduledRow = item.month_status === "SCHEDULED";
                const rowBusy = pendingId === item.auto_item_id;
                // 등록 버튼은 이번 달 거래가 없고 일시정지가 아닐 때만 활성이다(거래정책.md 10.4).
                const canRegister = !registered && !paused;
                return (
                  <li
                    key={item.auto_item_id}
                    className={`${cardClass} p-4 ${paused ? "bg-[var(--color-bg-secondary)]" : ""}`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-semibold text-[var(--color-text-primary)]">
                          <span className="truncate">{item.name}</span>
                          {registered && item.auto_registered_yn && (
                            <span role="img" aria-label="자동 등록">
                              ✔️
                            </span>
                          )}
                          {paused && (
                            <span className="shrink-0 rounded-full border border-[var(--color-border-primary)] px-2 py-0.5 text-[10px] font-semibold text-[var(--color-text-secondary)]">
                              일시정지
                            </span>
                          )}
                          {item.is_scheduled && (
                            <span className="shrink-0 rounded px-1 py-0.5 text-[10px] font-medium leading-none bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                              예정
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[var(--color-text-secondary)]">
                          {item.card_name} · {item.category_name} · 매월 {item.payment_day}일
                        </p>
                        <p className="mt-1 text-sm font-semibold text-[var(--color-danger)]">
                          {fmt(item.amount)}원
                        </p>
                        <p
                          className={`mt-1 text-xs ${
                            registered || scheduledRow
                              ? "text-[var(--color-text-secondary)]"
                              : "text-[var(--color-danger)]"
                          }`}
                        >
                          {registered
                            ? `이번 달 등록됨${item.transaction_date ? ` (${item.transaction_date.slice(5).replace("-", "/")})` : ""}`
                            : scheduledRow
                              ? "다음 달 등록 예정"
                              : "이번 달 등록 안 됨"}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`${itemLabel(item)} 수정`}
                        disabled={locked || isPending}
                        onClick={() => {
                          setFormError("");
                          setFormTarget({ type: "edit", item });
                        }}
                        className={iconButtonClass}
                      >
                        <Pencil size={18} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`${itemLabel(item)} 삭제`}
                        disabled={locked || isPending}
                        onClick={() => {
                          setDeleteError("");
                          setDeleteTarget(item);
                        }}
                        className={`${iconButtonClass} text-[var(--color-text-caption)] hover:text-[var(--color-danger)]`}
                      >
                        <X size={18} aria-hidden="true" />
                      </button>
                    </div>

                    {!scheduledRow && (
                    <div className="mt-3 flex gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          className="flex-1"
                          aria-label={`${itemLabel(item)} 이번 달 등록`}
                          disabled={!canRegister || locked || isPending || rowBusy}
                          onClick={() => registerMutation.mutate(item.auto_item_id)}
                        >
                          {rowBusy && registerMutation.isPending ? "등록 중..." : "등록"}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          className="flex-1"
                          aria-label={`${itemLabel(item)} ${paused ? "재개" : "일시정지"}`}
                          disabled={locked || isPending || rowBusy}
                          onClick={() =>
                            statusMutation.mutate({
                              id: item.auto_item_id,
                              status: paused ? "ACTIVE" : "PAUSED"
                            })
                          }
                        >
                          {paused ? (
                            <span className="inline-flex items-center gap-1">
                              <Play size={14} aria-hidden="true" />
                              재개
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Pause size={14} aria-hidden="true" />
                              일시정지
                            </span>
                          )}
                        </Button>
                      </div>
                    )}
                    {rowError?.id === item.auto_item_id && (
                      <p className="mt-2 text-sm text-[var(--color-danger)]" role="alert">
                        {rowError.message}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        </div>
      </div>

      {importOpen && (
        <AutoItemImportSheet disabled={locked} onClose={() => setImportOpen(false)} />
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 px-4 pb-8 sm:items-center sm:pb-0">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="auto-item-delete-title"
            className="w-full max-w-[400px] rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] p-6 shadow-xl"
          >
            <h2
              id="auto-item-delete-title"
              className="mb-2 text-base font-bold text-[var(--color-text-primary)]"
            >
              자동등록 항목 삭제
            </h2>
            <p className="mb-4 text-sm text-[var(--color-text-secondary)]">
              이 항목을 삭제할까요? 삭제하면 목록에서 빠지고 더 이상 자동으로 등록되지 않습니다. 이미 등록된
              거래는 그대로 남습니다.
            </p>
            <p className="mb-4 rounded-xl bg-[var(--color-bg-secondary)] p-3 text-sm font-medium text-[var(--color-text-primary)]">
              {itemLabel(deleteTarget)}
            </p>
            {deleteError && (
              <p className="mb-3 text-sm text-[var(--color-danger)]" role="alert">
                {deleteError}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={deleteMutation.isPending || locked}
                onClick={() => deleteMutation.mutate(deleteTarget.auto_item_id)}
                className="min-h-11 w-full rounded-xl bg-[var(--color-danger)] text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {deleteMutation.isPending ? "삭제 중..." : "삭제"}
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => setDeleteTarget(null)}
                className="min-h-11 w-full rounded-xl text-sm font-medium text-[var(--color-text-secondary)] disabled:opacity-50"
              >
                취소
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
