import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { ArrowRight, ChevronLeft, Circle, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { transactionApi } from "../../entities/transaction/api/transactionApi";
import { invalidateTransactionRelatedQueries } from "../../entities/transaction/lib/invalidateTransactionQueries";
import { isTransferTransaction } from "../../entities/transaction/lib/isTransfer";
import { categoryDisplayName } from "../../entities/transaction/lib/splitAllocations";
import { invalidateTransactionCaches } from "../../pwa/cache/cacheInvalidation";
import { addOfflineTransaction } from "../../pwa/indexed-db/repositories/offlineTransaction.repository";
import { enqueueSyncItem } from "../../pwa/indexed-db/repositories/syncQueue.repository";
import { usePwaStore } from "../../pwa/state/pwa.store";
import { accountApi } from "../../entities/account/api/accountApi";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { iconApi } from "../../entities/icon/api/iconApi";
import type { IconItem } from "../../entities/icon/model/icon.types";
import { IconRenderer } from "../../shared/ui/IconRenderer";
import type {
  InstallmentInfo,
  TransactionAllocation
} from "../../entities/transaction/model/transaction.types";
import { fixedExpenseApi } from "../../entities/fixed-expense/api/fixedExpenseApi";
import { toSupportErrorMessage } from "../../shared/api/apiError";
import { STALE_TIME } from "../../shared/constants/queryConfig";

function formatAmount(amount: number, type: "INCOME" | "EXPENSE"): string {
  const formatted = amount.toLocaleString("ko-KR");
  return type === "INCOME" ? `+${formatted}원` : `-${formatted}원`;
}

function formatDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]})`;
}

function getIcon(
  iconMap: Map<number, IconItem>,
  iconId: number | undefined,
  size = 16,
  className = "text-[var(--color-text-secondary)]"
): React.ReactNode {
  if (!iconId) return <Circle size={size} className={className} />;
  const icon = iconMap.get(iconId);
  if (!icon) return <Circle size={size} className={className} />;
  return (
    <IconRenderer
      providerType={icon.provider_type}
      providerKey={icon.provider_key}
      size={size}
      className={className}
    />
  );
}

interface RowProps {
  label: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
}
const Row: React.FC<RowProps> = ({ label, value, icon }) => (
  <div className="flex items-center justify-between px-6 py-4">
    <span className="shrink-0 text-sm text-[var(--color-text-secondary)]">{label}</span>
    <div className="ml-4 flex min-w-0 items-center gap-2">
      {icon && (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-secondary)]">
          {icon}
        </span>
      )}
      <span className="min-w-0 truncate text-right text-sm font-medium text-[var(--color-text-primary)]">
        {value}
      </span>
    </div>
  </div>
);

function fmt(n: number): string {
  return n.toLocaleString("ko-KR");
}

// 나눠 등록 항목(#461). 항목은 독립 거래가 아니라 결제를 카테고리별로 나눈 내역이며 읽기 전용으로 표시한다.
const AllocationSection: React.FC<{
  allocations: TransactionAllocation[];
  /** 없으면(할부) 총액 줄을 표시하지 않는다. */
  totalLabel?: string;
  iconMap: Map<number, IconItem>;
}> = ({ allocations, totalLabel, iconMap }) => {
  const total = allocations.reduce((sum, item) => sum + item.amount, 0);
  return (
    <div
      className="mt-4 rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] shadow-[0_4px_16px_var(--color-card-shadow)]"
      data-testid="allocation-section"
    >
      <div className="border-b border-[var(--color-border-secondary)] px-5 py-4">
        <p className="text-sm font-semibold text-[var(--color-text-primary)]">
          나눈 항목 ({allocations.length}개)
        </p>
      </div>
      <ul className="divide-y divide-[var(--color-border-secondary)]">
        {allocations.map((item) => (
          <li key={item.sort_order} className="flex items-center gap-3 px-5 py-3 text-sm">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-secondary)]">
              {getIcon(iconMap, item.icon_id ?? undefined)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-[var(--color-text-primary)]">{item.category_name}</p>
              {item.item_name && (
                <p className="truncate text-xs text-[var(--color-text-secondary)]">{item.item_name}</p>
              )}
            </div>
            <span className="shrink-0 font-medium text-[var(--color-text-primary)]">
              {item.amount.toLocaleString("ko-KR")}원
            </span>
          </li>
        ))}
      </ul>
      {totalLabel && (
        <div className="flex justify-between border-t border-[var(--color-border-secondary)] px-5 py-3 text-sm">
          <span className="text-[var(--color-text-secondary)]">{totalLabel}</span>
          <span className="font-semibold text-[var(--color-text-primary)]">{total.toLocaleString("ko-KR")}원</span>
        </div>
      )}
    </div>
  );
};

const InstallmentSection: React.FC<{
  seq: number;
  totalCount: number;
  info: InstallmentInfo;
}> = ({ seq, totalCount, info }) => {
  const totalInterest = info.total_interest ?? info.installment_items?.reduce((s, i) => s + (i.interest ?? 0), 0) ?? 0;
  return (
    <div className="mt-4 rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] shadow-[0_4px_16px_var(--color-card-shadow)]">
      <div className="px-5 py-4 border-b border-[var(--color-border-secondary)]">
        <p className="text-sm font-semibold text-[var(--color-text-primary)]">
          할부 정보 ({seq}/{totalCount}회차)
        </p>
      </div>
      <div className="divide-y divide-[var(--color-border-secondary)]">
        <div className="flex justify-between px-5 py-3 text-sm">
          <span className="text-[var(--color-text-secondary)]">원금</span>
          <span className="font-medium text-[var(--color-text-primary)]">{fmt(info.original_amount)}원</span>
        </div>
        {info.remaining_amount != null && (
          <div className="flex justify-between px-5 py-3 text-sm">
            <span className="text-[var(--color-text-secondary)]">남은 청구금액</span>
            <span className="font-medium text-[var(--color-text-primary)]">{fmt(info.remaining_amount)}원</span>
          </div>
        )}
        {totalInterest > 0 && (
          <div className="flex justify-between px-5 py-3 text-sm">
            <span className="text-[var(--color-text-secondary)]">총 이자</span>
            <span className="font-medium text-[var(--color-text-primary)]">{fmt(totalInterest)}원</span>
          </div>
        )}
      </div>
    </div>
  );
};

const TransactionDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const detailState = location.state as { editable?: boolean; returnTo?: string } | null;
  const editable = Boolean(detailState?.editable);
  const returnTo = detailState?.returnTo;
  const queryClient = useQueryClient();
  const [showDeleteDialog, setShowDeleteDialog] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState("");
  const [showSchedule, setShowSchedule] = React.useState(false);
  const [showMoveDate, setShowMoveDate] = React.useState(false);
  const [moveDate, setMoveDate] = React.useState("");
  const [moveError, setMoveError] = React.useState("");
  const isOffline = usePwaStore((state) => state.networkStatus) === "offline";

  const deleteMutation = useMutation({
    mutationFn: () => transactionApi.deleteTransaction(Number(id)),
    onSuccess: () => {
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      navigate("/transactions", { replace: true });
    },
    onError: (err: unknown) => {
      const code =
        err instanceof AxiosError
          ? (err.response?.data as { error?: { code?: string } })?.error?.code
          : undefined;
      setDeleteError(
        code === "ACCOUNT_004"
          ? "이 수입을 삭제하면 계좌 잔액이 마이너스가 됩니다. 관련 지출을 먼저 삭제하거나 수정해주세요."
          : "거래 삭제에 실패했습니다. 다시 시도해주세요."
      );
    }
  });

  const txQuery = useQuery({
    queryKey: ["transaction", id],
    queryFn: () => transactionApi.getTransaction(Number(id)),
    enabled: !!id
  });

  const tx = txQuery.data?.data;
  // 자동등록 항목으로 생성된 예정 거래(거래일이 오늘 이후)는 날짜를 옮길 수 있다(온라인 전용, #462).
  const occurrenceId = tx?.fixed_expense_occurrence_id ?? null;
  const isScheduledAutoItem = !!tx?.is_scheduled && occurrenceId !== null;

  const moveDateMutation = useMutation({
    mutationFn: (date: string) => fixedExpenseApi.moveScheduledDate(occurrenceId as number, date),
    onSuccess: () => {
      setShowMoveDate(false);
      setMoveError("");
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      void queryClient.invalidateQueries({ queryKey: ["fixed-expense"] });
    },
    onError: (err: unknown) => setMoveError(toSupportErrorMessage(err))
  });
  const isTransfer = !!tx && isTransferTransaction(tx);
  const transferGroupId = tx?.transfer_group_id ?? null;

  // transfer_group_id가 없는 레거시 계좌이동 거래(카테고리명 폴백으로만 판별된 경우)는 조회할 수 없어
  // "이동 경로" Row를 생략한다 — enabled: !!transferGroupId.
  const transferQuery = useQuery({
    queryKey: ["transfer", transferGroupId],
    queryFn: () => transactionApi.getTransfer(transferGroupId as string),
    enabled: !!transferGroupId
  });

  const iconsQuery = useQuery({
    queryKey: ["icons", "select"],
    queryFn: () => iconApi.getIcons(true),
    staleTime: STALE_TIME.LONG
  });

  const categoriesQuery = useQuery({
    queryKey: ["categories", "active"],
    queryFn: () => categoryApi.getCategories(true),
    staleTime: STALE_TIME.MEDIUM
  });

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => accountApi.getAccounts(),
    staleTime: STALE_TIME.MEDIUM,
    enabled: txQuery.data?.data?.wallet_type === "ACCOUNT"
  });

  const cardsQuery = useQuery({
    queryKey: ["cards"],
    queryFn: () => cardApi.getCards(),
    staleTime: STALE_TIME.MEDIUM,
    enabled: txQuery.data?.data?.wallet_type === "CARD"
  });

  const handleDelete = async () => {
    setDeleteError("");
    if (!tx) return;
    if (!navigator.onLine) {
      try {
        const payload = {
          transaction_type: tx.transaction_type,
          wallet_type: tx.wallet_type,
          wallet_id: tx.wallet_id,
          category_id: tx.category_id,
          amount: tx.amount,
          memo: tx.memo ?? undefined,
          transaction_date: tx.transaction_date
        };
        const offline = await addOfflineTransaction({
          ...payload,
          server_id: String(tx.transaction_id)
        });
        await enqueueSyncItem({
          local_id: offline.local_id,
          client_temp_id: offline.client_temp_id,
          server_id: String(tx.transaction_id),
          action: "DELETE",
          payload
        });
        usePwaStore.getState().setSyncStatus("pending_sync");
        invalidateTransactionRelatedQueries(queryClient);
        void invalidateTransactionCaches();
        navigate("/transactions", { replace: true });
      } catch {
        setDeleteError("오프라인 삭제 저장에 실패했습니다. 다시 시도해주세요.");
      }
      return;
    }
    deleteMutation.mutate();
  };

  const iconMap = React.useMemo(() => {
    const map = new Map<number, IconItem>();
    iconsQuery.data?.data?.items.forEach((icon) => map.set(icon.icon_id, icon));
    return map;
  }, [iconsQuery.data]);

  const categoryIconId = React.useMemo(() => {
    if (!tx) return undefined;
    return categoriesQuery.data?.data?.items.find((c) => c.category_id === tx.category_id)?.icon_id;
  }, [tx, categoriesQuery.data]);

  const walletIconId = React.useMemo(() => {
    if (!tx) return undefined;
    if (tx.wallet_type === "ACCOUNT") {
      return accountsQuery.data?.data?.items.find((a) => a.account_id === tx.wallet_id)?.icon_id;
    }
    return cardsQuery.data?.data?.items.find((c) => c.card_id === tx.wallet_id)?.icon_id;
  }, [tx, accountsQuery.data, cardsQuery.data]);

  const isIncome = tx?.transaction_type === "INCOME";
  const gradient = isTransfer
    ? "linear-gradient(160deg, var(--color-text-caption) 0%, var(--color-text-secondary) 100%)"
    : isIncome
      ? "linear-gradient(160deg, #7DD3FC 0%, #38BDF8 100%)"
      : "linear-gradient(160deg, var(--color-primary) 0%, #F98DD9 100%)";
  const heroShadow = isTransfer
    ? "0 6px 24px rgba(111,91,103,0.28)"
    : isIncome
      ? "0 6px 24px rgba(56,189,248,0.35)"
      : "0 6px 24px rgba(253,165,227,0.40)";
  const transfer = transferQuery.data?.data;

  return (
    <>
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <div className="mx-auto max-w-[480px] px-4 pb-10 pt-6">

        {/* 헤더 */}
        <div className="mb-8 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--color-text-secondary)] transition hover:bg-[var(--color-bg-secondary)]"
              aria-label="뒤로"
            >
              <ChevronLeft size={20} />
            </button>
            <h1 className="font-gamja text-2xl text-[var(--color-text-primary)]">상세내역</h1>
          </div>
          <div className="flex items-center gap-1">
            {editable && tx && !tx.wallet_deleted && (
              <button
                type="button"
                onClick={() => navigate(`/transactions/${id}/edit`, returnTo ? { state: { returnTo } } : undefined)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--color-text-secondary)] transition hover:bg-[var(--color-bg-secondary)]"
                aria-label="거래 수정"
              >
                <Pencil size={18} />
              </button>
            )}
            {tx?.wallet_deleted && (
              <button
                type="button"
                onClick={() => { setDeleteError(""); setShowDeleteDialog(true); }}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--color-danger)] transition hover:bg-[var(--color-danger-soft)]"
                aria-label="거래 삭제"
              >
                <Trash2 size={18} />
              </button>
            )}
          </div>
        </div>

        {/* 로딩 */}
        {txQuery.isLoading && (
          <div className="rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] shadow-[0_4px_16px_var(--color-card-shadow)]">
            <div className="animate-pulse rounded-t-2xl bg-[var(--color-primary-soft)] px-6 py-10 text-center">
              <div className="mx-auto h-16 w-16 rounded-2xl bg-white/40" />
              <div className="mx-auto mt-4 h-4 w-20 rounded-lg bg-white/40" />
              <div className="mx-auto mt-3 h-8 w-32 rounded-xl bg-white/40" />
              <div className="mx-auto mt-3 h-3 w-28 rounded-lg bg-white/40" />
            </div>
            <div className="divide-y divide-[var(--color-border-secondary)] pb-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex animate-pulse items-center justify-between px-6 py-4">
                  <div className="h-3.5 w-14 rounded-lg bg-[var(--color-bg-secondary)]" />
                  <div className="h-3.5 w-24 rounded-lg bg-[var(--color-bg-secondary)]" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 에러 */}
        {txQuery.isError && (
          <div
            className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-6 py-10 text-center"
            role="alert"
          >
            <p className="text-sm text-[var(--color-text-secondary)]">내역을 불러오지 못했습니다.</p>
            <button
              type="button"
              onClick={() => void txQuery.refetch()}
              className="flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-[var(--color-text-primary)] transition hover:bg-[var(--color-primary-hover)]"
            >
              <RefreshCw size={14} />
              다시 시도
            </button>
          </div>
        )}

        {/* 삭제된 지갑 안내 */}
        {tx?.wallet_deleted && (
          <div className="mb-4 rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] px-4 py-3">
            <p className="text-sm text-[var(--color-text-secondary)]">
              삭제된 지갑의 내역이라 수정이 불가능합니다.
            </p>
          </div>
        )}

        {/* 영수증 카드 */}
        {tx && (
          <div>
          <div
            className="relative rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)]"
            style={{ boxShadow: "0 4px 16px var(--color-card-shadow)" }}
          >
            {/* ── 상단: 히어로 섹션 ── */}
            <div
              className="rounded-t-[14px] px-6 pb-8 pt-8 text-center"
              style={{ background: gradient, boxShadow: heroShadow }}
            >
              {/* 아이콘 */}
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-white/25">
                {getIcon(iconMap, categoryIconId, 28, "text-white")}
              </div>

              {/* 카테고리명 */}
              <p className="text-sm font-medium text-white/80">
                {categoryDisplayName(tx)}
              </p>

              {/* 금액 */}
              <p className="mt-2 text-4xl font-bold tracking-tight text-white">
                {formatAmount(tx.amount + (tx.interest ?? 0), tx.transaction_type)}
              </p>

              {/* 날짜 */}
              <p className="mt-2 text-sm text-white/70">{formatDate(tx.transaction_date)}</p>
            </div>

            {/* ── 점선 구분선 + 반원 노치 ── */}
            <div className="relative flex items-center py-4">
              {/* 왼쪽 노치 */}
              <div
                className="absolute -left-3.5 z-10 h-7 w-7 rounded-full"
                style={{ backgroundColor: "var(--color-bg-primary)" }}
              />
              {/* 점선 */}
              <div
                className="flex-1 border-t-2 border-dashed"
                style={{ borderColor: "var(--color-border-primary)", marginLeft: "14px", marginRight: "14px" }}
              />
              {/* 오른쪽 노치 */}
              <div
                className="absolute -right-3.5 z-10 h-7 w-7 rounded-full"
                style={{ backgroundColor: "var(--color-bg-primary)" }}
              />
            </div>

            {/* ── 하단: 상세 정보 ── */}
            <div className="divide-y divide-[var(--color-border-secondary)] pb-2">
              <Row
                label="거래 유형"
                value={isTransfer ? "계좌이동" : isIncome ? "수입" : "지출"}
              />
              {isTransfer && transfer && (
                <Row
                  label="이동 경로"
                  value={
                    <span className="inline-flex items-center gap-1">
                      {transfer.from_account_name}
                      {transfer.from_account_deleted ? " [삭제됨]" : ""}
                      <ArrowRight size={14} className="shrink-0 text-[var(--color-text-secondary)]" />
                      {transfer.to_account_name}
                      {transfer.to_account_deleted ? " [삭제됨]" : ""}
                    </span>
                  }
                />
              )}
              <Row
                label="지갑"
                value={`${tx.wallet_name} (${tx.wallet_type === "ACCOUNT" ? "계좌" : "카드"})${tx.wallet_deleted ? " [삭제됨]" : ""}`}
                icon={getIcon(iconMap, walletIconId)}
              />
              {tx.installment_seq != null && tx.installment_total_count != null && (
                <Row
                  label="할부 회차"
                  value={`${tx.installment_seq}/${tx.installment_total_count}회차`}
                />
              )}
              {tx.memo && <Row label="메모" value={tx.memo} />}
              {isScheduledAutoItem && (
                <>
                  <Row label="상태" value="예정 거래" />
                  {tx.fixed_expense_target_month && (
                    <Row
                      label="등록 대상 월"
                      value={`${Number(tx.fixed_expense_target_month.slice(0, 4))}년 ${Number(
                        tx.fixed_expense_target_month.slice(5, 7)
                      )}월분`}
                    />
                  )}
                </>
              )}
            </div>
          </div>

          {tx.category_split_yn && (tx.allocations?.length ?? 0) > 0 && (
            <AllocationSection
              allocations={tx.allocations ?? []}
              totalLabel={tx.installment_info ? undefined : "결제 총액"}
              iconMap={iconMap}
            />
          )}

          {isScheduledAutoItem && (
            <div className="mt-4 rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] p-5 shadow-[0_4px_16px_var(--color-card-shadow)]">
              {!showMoveDate ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    이 거래의 날짜만 옮길 수 있어요. 자동등록 항목의 매월 결제일은 바뀌지 않아요.
                  </p>
                  <button
                    type="button"
                    disabled={isOffline}
                    onClick={() => {
                      setMoveDate(tx.transaction_date);
                      setMoveError("");
                      setShowMoveDate(true);
                    }}
                    className="min-h-11 shrink-0 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] px-4 text-sm font-semibold text-[var(--color-text-secondary)] transition hover:bg-[var(--color-primary-soft)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    날짜 이동
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1 text-sm font-medium text-[var(--color-text-secondary)]">
                    옮길 날짜
                    <input
                      type="date"
                      value={moveDate}
                      onChange={(e) => setMoveDate(e.target.value)}
                      disabled={moveDateMutation.isPending}
                      className="min-h-11 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 py-2 text-base text-[var(--color-text-primary)]"
                    />
                  </label>
                  {isOffline && (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      오프라인에서는 날짜를 옮길 수 없어요.
                    </p>
                  )}
                  {moveError && (
                    <p className="text-sm text-[var(--color-danger)]" role="alert">
                      {moveError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={
                        !moveDate ||
                        moveDate === tx.transaction_date ||
                        moveDateMutation.isPending ||
                        isOffline
                      }
                      onClick={() => moveDateMutation.mutate(moveDate)}
                      className="min-h-11 flex-1 rounded-xl bg-[var(--color-primary)] text-sm font-semibold text-[var(--color-text-primary)] transition disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {moveDateMutation.isPending ? "옮기는 중..." : "이 날짜로 옮기기"}
                    </button>
                    <button
                      type="button"
                      disabled={moveDateMutation.isPending}
                      onClick={() => {
                        setShowMoveDate(false);
                        setMoveError("");
                      }}
                      className="min-h-11 rounded-xl px-4 text-sm font-medium text-[var(--color-text-secondary)] disabled:opacity-50"
                    >
                      취소
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tx.installment_seq != null && tx.installment_total_count != null && tx.installment_info && (
            <>
              <InstallmentSection
                seq={tx.installment_seq}
                totalCount={tx.installment_total_count}
                info={tx.installment_info}
              />
              <div className="mt-4 flex justify-end pr-5">
                <button
                  type="button"
                  onClick={() => setShowSchedule((v) => !v)}
                  className="text-xs text-[var(--color-text-caption)] transition hover:text-[var(--color-text-secondary)]"
                >
                  {showSchedule ? "닫기" : "할부 전체 일정"}
                </button>
              </div>
              {showSchedule && tx.installment_info.installment_items && tx.installment_info.installment_items.length > 0 && (
                <div className="mt-4 rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] shadow-[0_4px_16px_var(--color-card-shadow)]">
                  <div className="divide-y divide-[var(--color-border-secondary)]">
                    {tx.installment_info.installment_items.map((item) => {
                      const isCurrent = item.installment_seq === tx.installment_seq;
                      return (
                        <div
                          key={item.installment_seq}
                          className={`flex items-center gap-3 px-5 py-3 text-sm ${isCurrent ? "font-semibold text-[var(--color-primary)]" : "text-[var(--color-text-secondary)]"}`}
                        >
                          <span className="w-20 shrink-0 whitespace-nowrap">{item.installment_seq}/{tx.installment_total_count}회차</span>
                          <span className="flex-1">{item.transaction_date}</span>
                          <div className="shrink-0 text-right">
                            <p>원금 {fmt(item.amount)}원</p>
                            <p className="text-[10px]">이자 {fmt(item.interest ?? 0)}원</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
          </div>
        )}

      </div>
    </div>

    {showDeleteDialog && (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 px-4 pb-8 sm:items-center sm:pb-0">
        <div className="w-full max-w-[400px] rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] p-6 shadow-xl">
          <h2 className="mb-2 text-base font-bold text-[var(--color-text-primary)]">거래 삭제</h2>
          {tx?.installment_total_count != null ? (
            <p className="mb-4 text-sm text-[var(--color-text-secondary)]">
              할부 거래를 삭제하면{" "}
              <span className="font-semibold text-[var(--color-danger)]">{tx.installment_total_count}개월 전체 할부 내역</span>
              이 모두 삭제됩니다. 삭제된 거래는 복구할 수 없습니다.
            </p>
          ) : (
            <p className="mb-4 text-sm text-[var(--color-text-secondary)]">
              이 거래를 삭제하시겠습니까? 삭제된 거래는 복구할 수 없습니다.
            </p>
          )}
          {tx?.fixed_expense_occurrence_id != null && (
            <p className="mb-4 rounded-xl bg-[var(--color-bg-secondary)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
              자동등록 항목에 연결된 거래를 삭제하면 해당 월은 취소로 처리되며, 자동으로 다시 등록되지 않습니다. 이번 달은 "등록 안 됨"으로 표시됩니다.
            </p>
          )}
          {deleteError && (
            <p className="mb-4 rounded-xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)]">
              {deleteError}
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => { setShowDeleteDialog(false); setDeleteError(""); }}
              disabled={deleteMutation.isPending}
              className="flex-1 min-h-11 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] text-sm font-medium text-[var(--color-text-secondary)] transition hover:bg-[var(--color-bg-primary)] disabled:opacity-50"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={deleteMutation.isPending}
              className="flex-1 min-h-11 rounded-xl bg-[var(--color-danger)] text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {deleteMutation.isPending ? "삭제 중..." : "삭제"}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
};

export default TransactionDetailPage;
