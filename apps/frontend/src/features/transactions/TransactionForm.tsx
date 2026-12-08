import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { z } from "zod";
import { transactionApi } from "../../entities/transaction/api/transactionApi";
import { invalidateTransactionRelatedQueries } from "../../entities/transaction/lib/invalidateTransactionQueries";
import { invalidateCategoryCaches, invalidateTransactionCaches } from "../../pwa/cache/cacheInvalidation";
import { addOfflineTransaction } from "../../pwa/indexed-db/repositories/offlineTransaction.repository";
import { enqueueSyncItem } from "../../pwa/indexed-db/repositories/syncQueue.repository";
import { usePwaStore } from "../../pwa/state/pwa.store";
import { runSyncQueue } from "../../pwa/sync/syncQueue.service";
import type { TransactionDetailItem } from "../../entities/transaction/model/transaction.types";
import {
  FALLBACK_SPLIT_DISPLAY_NAME,
  allocationsToItems,
  formatSplitSummary,
  isSameSplit,
  itemsToAllocationInputs,
  pickRepresentativeItem,
  sumItems,
  type SplitItem
} from "../../entities/transaction/lib/splitAllocations";
import { CategorySplitSheet, type SplitCategoryOption } from "./CategorySplitSheet";
import { accountApi } from "../../entities/account/api/accountApi";
import { cardApi } from "../../entities/card/api/cardApi";
import { categoryApi } from "../../entities/category/api/categoryApi";
import { sortCategoriesByName } from "../../entities/category/lib/sortCategories";
import { iconApi } from "../../entities/icon/api/iconApi";
import type { IconItem } from "../../entities/icon/model/icon.types";
import { IconDropdown, type DropdownOption } from "../../shared/ui/IconDropdown";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { useTimezone } from "../../shared/hooks/useTimezone";
import { getNextMonthNumber, getTodayInTimezone } from "../../shared/utils/date";
import { STALE_TIME } from "../../shared/constants/queryConfig";
import { KOREAN_TEXT_INPUT_PROPS } from "../../shared/constants/inputIme";
import { useNumericFieldProps } from "../../shared/hooks/useNumericFieldProps";
import {
  CLIENT_ERROR_CODES,
  formatSupportError,
  getApiErrorCode,
  toSupportErrorMessage
} from "../../shared/api/apiError";
import { PUBLIC_ERROR_CODES } from "../../../../../packages/shared-types/src/errorCodes";

/** 직접 입력한 카테고리(아직 만들어지지 않음)를 가리키는 화면 전용 ID. 서버에는 category_name을 보낸다. */
const TYPED_CATEGORY_ID = -1;
const TYPED_ONLINE_ONLY_MESSAGE = "직접 입력한 카테고리는 온라인에서만 저장할 수 있습니다.";
const HIDDEN_CATEGORY_SERVER_MESSAGE =
  "숨김 상태인 카테고리와 같은 이름입니다. 카테고리 관리에서 표시를 켠 뒤 선택해 주세요.";

function toSaveErrorMessage(error: unknown): string {
  return getApiErrorCode(error) === PUBLIC_ERROR_CODES.categoryHidden
    ? HIDDEN_CATEGORY_SERVER_MESSAGE
    : toSupportErrorMessage(error);
}

function createSchema(today: string, skipFutureDateCheck = false) {
  const dateField = skipFutureDateCheck
    ? z.string().min(1, "날짜를 선택해주세요.")
    : z.string().min(1, "날짜를 선택해주세요.").refine((v) => v <= today, "미래 날짜는 등록할 수 없습니다.");

  return z
    .object({
      transaction_type: z.enum(["INCOME", "EXPENSE"]),
      wallet_type: z.enum(["ACCOUNT", "CARD"]),
      wallet_id: z.number().min(1, "지갑을 선택해주세요."),
      category_id: z
        .number()
        .refine((v) => v >= 1 || v === TYPED_CATEGORY_ID, "카테고리를 선택해주세요."),
      amount: z
        .number({ invalid_type_error: "금액을 입력해주세요." })
        .min(1, "금액은 1원 이상이어야 합니다."),
      transaction_date: dateField,
      memo: z.string().max(200, "메모는 200자 이하여야 합니다.").optional()
    })
    .refine((d) => !(d.transaction_type === "INCOME" && d.wallet_type === "CARD"), {
      message: "카드로 수입 거래를 저장할 수 없습니다.",
      path: ["wallet_type"]
    });
}

const SPLIT_SUM_MISMATCH_MESSAGE = "나눈 항목 합계가 금액과 다릅니다. 나누기에서 항목을 다시 맞춰주세요.";
const SPLIT_ONLINE_ONLY_MESSAGE = "카테고리를 나눈 결제는 온라인에서만 저장할 수 있습니다.";
export const SPLIT_RESET_WARNING = "지갑을 바꾸면 나눈 항목 입력이 사라집니다.";

// 메인 폼
interface TransactionFormProps {
  onSuccess: () => void;
  onCreated?: (draft: { transaction_date: string; amount: number; memo?: string }) => void;
  /** 수정 화면에서는 거래 상세 응답(나눠 등록 항목 allocations 포함)을 전달한다. */
  initialData?: TransactionDetailItem;
  transactionId?: number;
  readOnly?: boolean;
  futureInstallment?: boolean;
  receiptDraft?: { fields: { transactionDate?: { value: string }; totalAmount?: { value: number } }; items: Array<{ value: string }> };
  /** 지갑별 거래내역 화면에서 진입 시, 등록할 지갑을 고정하기 위한 값(수정 모드에서는 무시됨) */
  lockedWallet?: { walletType: "ACCOUNT" | "CARD"; walletId: number };
}

export const TransactionForm: React.FC<TransactionFormProps> = ({
  onSuccess,
  initialData,
  transactionId,
  readOnly = false,
  futureInstallment = false,
  receiptDraft,
  onCreated,
  lockedWallet
}) => {
  const isEditMode = !!transactionId;
  const isWalletLocked = !isEditMode && !!lockedWallet;
  const queryClient = useQueryClient();
  const timezone = useTimezone();
  const numericFieldProps = useNumericFieldProps();
  const today = React.useMemo(() => getTodayInTimezone(timezone), [timezone]);
  const schema = React.useMemo(() => createSchema(today, futureInstallment), [today, futureInstallment]);

  const [txType, setTxType] = React.useState<"INCOME" | "EXPENSE">(
    initialData?.transaction_type ?? "EXPENSE"
  );
  const [walletId, setWalletId] = React.useState<number>(
    initialData?.wallet_id ?? lockedWallet?.walletId ?? 0
  );
  const [walletType, setWalletType] = React.useState<"ACCOUNT" | "CARD">(
    initialData?.wallet_type ?? lockedWallet?.walletType ?? "ACCOUNT"
  );
  const [walletKey, setWalletKey] = React.useState<string>(() => {
    if (initialData) return `${initialData.wallet_type}-${initialData.wallet_id}`;
    if (lockedWallet) return `${lockedWallet.walletType}-${lockedWallet.walletId}`;
    return "";
  });
  const [categoryId, setCategoryId] = React.useState<number>(initialData?.category_id ?? 0);
  // 항목 1개를 직접 입력으로 확정한 이름(#461). categoryId가 TYPED_CATEGORY_ID일 때만 쓴다.
  const [typedCategoryName, setTypedCategoryName] = React.useState<string>("");
  const [amountStr, setAmountStr] = React.useState<string>(
    initialData ? initialData.amount.toLocaleString("ko-KR") : ""
  );
  const [interestStr, setInterestStr] = React.useState<string>(() => {
    if (!initialData?.interest) return "";
    return initialData.interest.toLocaleString("ko-KR");
  });
  const [date, setDate] = React.useState<string>(() => initialData?.transaction_date ?? getTodayInTimezone(timezone));
  const [memo, setMemo] = React.useState<string>(initialData?.memo ?? "");
  const [installmentMonthsStr, setInstallmentMonthsStr] = React.useState<string>("");
  const [nextMonthCash, setNextMonthCash] = React.useState<boolean>(
    initialData?.next_month_cash_yn ?? false
  );
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [apiError, setApiError] = React.useState<string>("");

  // 카드 결제 나눠 등록(#461). null이면 단일 카테고리이다. 수정 화면에서는 저장된 항목으로 시작한다.
  // 할부 회차 거래도 같은 항목 편집 창으로 나눈다(항목은 결제 전체에 적용되고 합계 기준은 최초 원금이다).
  const savedSplit = React.useMemo<SplitItem[] | null>(
    () => (initialData?.category_split_yn ? allocationsToItems(initialData.allocations) : null),
    [initialData]
  );
  const savedDisplayName = initialData?.category_split_yn ? (initialData.split_display_name ?? null) : null;
  const [appliedSplit, setAppliedSplit] = React.useState<SplitItem[] | null>(savedSplit);
  // 나눈 결제의 표시 이름(#461). 나눈 입력과 함께 초기화된다. null이면 표시 이름 없음(대표 카테고리명 표시).
  const [appliedDisplayName, setAppliedDisplayName] = React.useState<string | null>(savedDisplayName);
  const [showSplitSheet, setShowSplitSheet] = React.useState(false);
  const [splitSheetError, setSplitSheetError] = React.useState("");
  // 나눈 입력이 있는 상태에서 카드가 아닌 지갑으로 바뀔 때 띄우는 경고(확인 전까지 변경을 보류한다).
  const [pendingReset, setPendingReset] = React.useState<DropdownOption | null>(null);

  React.useEffect(() => {
    if (!receiptDraft || isEditMode) return;
    if (receiptDraft.fields.transactionDate?.value) setDate(receiptDraft.fields.transactionDate.value);
    if (receiptDraft.fields.totalAmount?.value) setAmountStr(receiptDraft.fields.totalAmount.value.toLocaleString("ko-KR"));
    if (receiptDraft.items.length) setMemo(receiptDraft.items.map((item) => item.value).join(", "));
  }, [receiptDraft, isEditMode]);

  const isInstallmentTx = !!initialData?.installment_id;

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => accountApi.getAccounts({ include_balance: true }),
    staleTime: STALE_TIME.REALTIME,
    refetchOnMount: "always"
  });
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
  // 직접 입력한 이름이 숨김 카테고리와 같은지 확인하기 위한 목록(#461).
  const hiddenCategoriesQuery = useQuery({
    queryKey: ["categories", "hidden"],
    queryFn: () => categoryApi.getCategories(false),
    staleTime: STALE_TIME.MEDIUM,
    enabled: showSplitSheet
  });
  const networkStatus = usePwaStore((state) => state.networkStatus);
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

  const walletOptions: DropdownOption[] = React.useMemo(() => {
    const accounts = (accountsQuery.data?.data?.items ?? []).map((a) => ({
      id: `ACCOUNT-${a.account_id}`,
      label: a.account_name,
      sublabel: undefined,
      iconId: a.icon_id,
      group: "계좌",
      disabled: false,
    }));
    const cards = (cardsQuery.data?.data?.items ?? []).map((c) => ({
      id: `CARD-${c.card_id}`,
      label: c.card_name,
      iconId: c.icon_id,
      group: "카드",
      disabled: txType === "INCOME",
    }));
    return [...accounts, ...cards];
  }, [accountsQuery.data, cardsQuery.data, txType]);

  const categoryOptions: DropdownOption[] = React.useMemo(
    () =>
      sortCategoriesByName(categoriesQuery.data?.data?.items ?? []).map((cat) => ({
        id: cat.category_id,
        label: cat.category_name,
        iconId: cat.icon_id
      })),
    [categoriesQuery.data]
  );

  // 나눠 등록 항목 편집 창의 카테고리 선택지. 이미 저장된 항목이 쓰는 숨김 카테고리는 계속 표시한다
  // (새로 선택하는 것만 막는 정책, 거래정책 8.5.2).
  const splitCategoryOptions: SplitCategoryOption[] = React.useMemo(() => {
    const options = categoryOptions.map((option) => ({ id: Number(option.id), label: option.label }));
    const known = new Set(options.map((option) => option.id));
    for (const allocation of initialData?.allocations ?? []) {
      if (!known.has(allocation.category_id)) {
        known.add(allocation.category_id);
        options.push({ id: allocation.category_id, label: allocation.category_name });
      }
    }
    return options;
  }, [categoryOptions, initialData]);

  const categoryNameOf = React.useCallback(
    (id: number) =>
      id === TYPED_CATEGORY_ID
        ? typedCategoryName
        : (splitCategoryOptions.find((option) => option.id === id)?.label ?? "카테고리"),
    [splitCategoryOptions, typedCategoryName]
  );

  // 직접 입력해 둔 이름은 저장 전까지 카테고리 칸에 선택값으로 보여준다(아이콘은 저장 시 쓰는 점 세 개).
  const categoryDropdownOptions: DropdownOption[] = React.useMemo(() => {
    if (categoryId !== TYPED_CATEGORY_ID) return categoryOptions;
    const typedIcon = iconsQuery.data?.data?.items.find((icon) => icon.provider_key === "ellipsis");
    return [
      ...categoryOptions,
      { id: TYPED_CATEGORY_ID, label: typedCategoryName, iconId: typedIcon?.icon_id ?? 0 }
    ];
  }, [categoryId, categoryOptions, typedCategoryName, iconsQuery.data]);

  // 직접 입력한 카테고리를 저장하면 새 카테고리가 생길 수 있으므로 카테고리 목록을 다시 불러온다.
  function refreshCategories() {
    const typed =
      categoryId === TYPED_CATEGORY_ID || !!appliedSplit?.some((item) => item.newName !== undefined);
    if (!typed) return;
    void queryClient.invalidateQueries({ queryKey: ["categories"] });
    void invalidateCategoryCaches();
  }

  const createMutation = useMutation({
    mutationFn: transactionApi.createTransaction,
    onSuccess: (_result, variables) => {
      refreshCategories();
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      onCreated?.({ transaction_date: variables.transaction_date, amount: variables.amount, ...(variables.memo ? { memo: variables.memo } : {}) });
      onSuccess();
    },
    onError: (error: unknown) => setApiError(toSaveErrorMessage(error))
  });

  const updateMutation = useMutation({
    mutationFn: (data: Parameters<typeof transactionApi.updateTransaction>[1]) =>
      transactionApi.updateTransaction(transactionId!, data),
    onSuccess: () => {
      refreshCategories();
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      onSuccess();
    },
    onError: (error: unknown) => setApiError(toSaveErrorMessage(error))
  });

  const convertMutation = useMutation({
    // 나눈 항목을 바꾼 채로 할부 전환하면 먼저 항목을 저장한 뒤 전환한다(전환은 저장된 항목을 할부 항목으로 보존한다).
    mutationFn: async ({
      months,
      splitUpdate
    }: {
      months: number;
      splitUpdate?: Parameters<typeof transactionApi.updateTransaction>[1];
    }) => {
      if (splitUpdate) await transactionApi.updateTransaction(transactionId!, splitUpdate);
      return transactionApi.convertToInstallment(transactionId!, {
        installment_months: months,
        timezone
      });
    },
    onSuccess: () => {
      refreshCategories();
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      onSuccess();
    },
    onError: (error: unknown) => setApiError(toSaveErrorMessage(error))
  });

  // 할부 회차 수정(#461): 나눈 항목을 바꿨다면 재분류를 먼저 저장한 뒤 이자·메모를 저장한다.
  // 항목 검증 오류(TX_010·TX_011 등)는 재분류에서 쓰기 전에 거절되므로 아무것도 저장되지 않는다.
  // 재분류만 저장되고 이자 저장이 실패하면 상세를 다시 불러와 저장된 항목을 반영한다(재시도는 멱등).
  const installmentSaveMutation = useMutation({
    mutationFn: async ({
      installmentId,
      reclassify,
      interest,
      memo: nextMemo
    }: {
      installmentId: number;
      reclassify: Parameters<typeof transactionApi.reclassifyInstallment>[1];
      interest: number;
      memo?: string;
    }) => {
      await transactionApi.reclassifyInstallment(installmentId, reclassify);
      try {
        await transactionApi.updateTransaction(transactionId!, {
          interest,
          memo: nextMemo,
          timezone
        });
      } catch (error) {
        invalidateTransactionRelatedQueries(queryClient);
        void invalidateTransactionCaches();
        throw error;
      }
    },
    onSuccess: () => {
      refreshCategories();
      invalidateTransactionRelatedQueries(queryClient);
      void invalidateTransactionCaches();
      onSuccess();
    },
    onError: (error: unknown) => setApiError(toSaveErrorMessage(error))
  });

  const mutation = isEditMode ? updateMutation : createMutation;

  // "n월 현금 동일 사용"은 계좌 지출 거래에서만 노출한다. 카드/수입으로 바꾸면 체크박스를 숨기고
  // false로 저장한다(체크 상태는 되돌아왔을 때를 위해 화면 state에만 남겨둔다).
  const nextMonthCashEligible = walletType === "ACCOUNT" && walletId > 0 && txType === "EXPENSE";
  const nextMonthCashPayload = { next_month_cash_yn: nextMonthCashEligible && nextMonthCash };

  // "고정지출" 체크는 #462에서 관리 화면 "거래관리 > 자동등록 거래"로 옮겼으므로 등록·수정 화면에서 제거했다(화면정의 고정지출 체크박스).
  // fixed_expense_yn은 하위호환 필드로 남기며 이 화면은 값을 보내지 않는다. 서버는 카드 일시불 지출이 아니게 된 거래의 값을 스스로 false로 정리한다.
  const isInstallmentInput =
    isInstallmentTx || (!!installmentMonthsStr && parseInt(installmentMonthsStr, 10) >= 2);

  // 나눈 입력을 초기화한다(카테고리도 다시 고르게 한다: 화면정의 "나누기 취소").
  function resetSplit() {
    setAppliedSplit(null);
    setAppliedDisplayName(null);
    setCategoryId(0);
  }

  function handleTxTypeChange(type: "INCOME" | "EXPENSE") {
    setTxType(type);
    // 직접 입력 카테고리는 카드 지출에서만 쓸 수 있다.
    if (type === "INCOME" && categoryId === TYPED_CATEGORY_ID) setCategoryId(0);
    if (type === "INCOME" && walletType === "CARD") {
      setWalletId(0);
      setWalletKey("");
      setWalletType("ACCOUNT");
      setInstallmentMonthsStr("");
    }
    setErrors({});
  }

  function handleWalletSelect(option: DropdownOption) {
    // 카드 → 다른 카드는 경고 없이 나눈 입력을 유지하고, 카드가 아닌 지갑으로 바꿀 때만 경고 후 초기화한다.
    if (appliedSplit && String(option.id).startsWith("ACCOUNT")) {
      setPendingReset(option);
      return;
    }
    applyWalletSelect(option);
  }

  function confirmPendingReset() {
    const pending = pendingReset;
    setPendingReset(null);
    if (!pending) return;
    resetSplit();
    applyWalletSelect(pending);
  }

  function applyWalletSelect(option: DropdownOption) {
    const key = String(option.id);
    const newWalletType = key.startsWith("ACCOUNT") ? "ACCOUNT" : "CARD";
    const numericId = parseInt(key.split("-")[1], 10);
    if (walletType === "CARD" && newWalletType === "ACCOUNT") {
      setInstallmentMonthsStr("");
    }
    if (newWalletType === "ACCOUNT" && categoryId === TYPED_CATEGORY_ID) setCategoryId(0);
    setWalletKey(key);
    setWalletId(numericId);
    setWalletType(newWalletType);
    setErrors((e) => ({ ...e, wallet_id: "", wallet_type: "" }));
  }

  const hasCategory = categoryId > 0 || categoryId === TYPED_CATEGORY_ID;
  // 나누지 않은 결제의 카테고리가 직접 입력인 상태
  const typedSingle = !appliedSplit && categoryId === TYPED_CATEGORY_ID;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    (document.activeElement as HTMLElement)?.blur();
    setApiError("");
    mutation.reset();

    // 할부 수정: 이자만 전송
    if (isEditMode && isInstallmentTx) {
      const interestAmount = interestStr ? parseInt(interestStr.replace(/,/g, ""), 10) : 0;
      if (isNaN(interestAmount) || interestAmount < 0) {
        setErrors({ interest: "이자는 0원 이상이어야 합니다." });
        return;
      }
      setErrors({});
      const installmentSplitChanged = !splitUnchanged;
      if (installmentSplitChanged && !navigator.onLine) {
        setApiError(SPLIT_ONLINE_ONLY_MESSAGE);
        return;
      }
      if (installmentSplitChanged && initialData?.installment_id) {
        if (appliedSplit && sumItems(appliedSplit) !== splitTotal) {
          setErrors({ category_id: SPLIT_SUM_MISMATCH_MESSAGE });
          return;
        }
        if (!appliedSplit && !hasCategory) {
          setErrors({ category_id: "나누기를 해제하려면 적용할 카테고리를 선택해주세요." });
          return;
        }
        installmentSaveMutation.mutate({
          installmentId: initialData.installment_id,
          reclassify: appliedSplit
            ? {
                allocations: itemsToAllocationInputs(appliedSplit),
                ...(appliedDisplayName ? { split_display_name: appliedDisplayName } : {})
              }
            : {
                allocations: null,
                ...(typedSingle ? { category_name: typedCategoryName } : { category_id: categoryId })
              },
          interest: interestAmount,
          memo: memo || undefined
        });
        return;
      }
      if (!navigator.onLine) {
        void (async () => {
          try {
            const offline = await addOfflineTransaction({
              transaction_type: txType,
              wallet_type: walletType,
              wallet_id: walletId,
              category_id: categoryId,
              amount: initialData?.amount ?? 0,
              transaction_date: date,
              server_id: String(transactionId)
            });
            await enqueueSyncItem({
              local_id: offline.local_id,
              client_temp_id: offline.client_temp_id,
              server_id: String(transactionId),
              action: "UPDATE",
              payload: { interest: interestAmount }
            });
            usePwaStore.getState().setSyncStatus("pending_sync");
            invalidateTransactionRelatedQueries(queryClient);
            onSuccess();
          } catch {
            setApiError(formatSupportError(CLIENT_ERROR_CODES.offline));
          }
        })();
        return;
      }
      updateMutation.mutate({ interest: interestAmount, memo: memo || undefined, timezone });
      return;
    }

    const parsed = schema.safeParse({
      transaction_type: txType,
      wallet_type: walletType,
      wallet_id: walletId,
      category_id: categoryId,
      amount: amountStr ? parseInt(amountStr.replace(/,/g, ""), 10) : NaN,
      transaction_date: date,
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

    // 나눈 항목 합계와 결제 금액(할부는 최초 원금)이 달라진 채로는 저장하지 않는다. 서버는 비례 재배분하지 않는다.
    if (appliedSplit && sumItems(appliedSplit) !== splitTotalFor(parsed.data.amount)) {
      setErrors({ amount: SPLIT_SUM_MISMATCH_MESSAGE });
      return;
    }
    if (!navigator.onLine && (appliedSplit || savedSplit)) {
      setApiError(SPLIT_ONLINE_ONLY_MESSAGE);
      return;
    }
    if (!navigator.onLine && typedSingle) {
      setApiError(TYPED_ONLINE_ONLY_MESSAGE);
      return;
    }
    // 직접 입력 카테고리(#461)는 category_id 대신 category_name을 보낸다. 나눈 결제는 항목에 담겨 있다.
    const categoryPayload: { category_id?: number; category_name?: string } =
      parsed.data.category_id !== TYPED_CATEGORY_ID
        ? { category_id: parsed.data.category_id }
        : appliedSplit
          ? {}
          : { category_name: typedCategoryName };
    // 나눠 등록 요청 필드(#461). 나눈 입력이 있으면 항목 전체를 보내고, 저장된 나눔을 해제했으면 null을 보낸다.
    // 표시 이름은 allocations 배열과 함께만 보낸다(해제 시 서버가 삭제).
    const splitPayload: {
      allocations?: ReturnType<typeof itemsToAllocationInputs> | null;
      split_display_name?: string;
    } = appliedSplit
        ? {
            allocations: itemsToAllocationInputs(appliedSplit),
            ...(appliedDisplayName ? { split_display_name: appliedDisplayName } : {})
          }
        : isEditMode && savedSplit
          ? { allocations: null }
          : {};

    const installmentMonths =
      !isEditMode && walletType === "CARD" && txType === "EXPENSE" && installmentMonthsStr
        ? parseInt(installmentMonthsStr, 10)
        : undefined;

    setErrors({});
    // 1개월은 일시불과 동일 처리
    const installmentPayload =
      installmentMonths && installmentMonths >= 2
        ? { installment: { installment_months: installmentMonths } }
        : {};

    if (!navigator.onLine) {
      void (async () => {
        try {
          const offline = await addOfflineTransaction({
            ...parsed.data,
            ...(isEditMode && transactionId ? { server_id: String(transactionId) } : {})
          });
          await enqueueSyncItem({
            local_id: offline.local_id,
            client_temp_id: offline.client_temp_id,
            server_id: isEditMode && transactionId ? String(transactionId) : undefined,
            action: isEditMode ? "UPDATE" : "CREATE",
            payload: { ...parsed.data, ...installmentPayload, ...nextMonthCashPayload }
          });
          usePwaStore.getState().setSyncStatus("pending_sync");
          invalidateTransactionRelatedQueries(queryClient);
          onSuccess();
        } catch {
          setApiError(formatSupportError(CLIENT_ERROR_CODES.offline));
        }
      })();
      return;
    }
    if (isEditMode) {
      const convertMonths =
        !isInstallmentTx && walletType === "CARD" && txType === "EXPENSE" && installmentMonthsStr
          ? parseInt(installmentMonthsStr, 10)
          : undefined;
      if (convertMonths && convertMonths >= 2) {
        convertMutation.mutate({
          months: convertMonths,
          splitUpdate:
            splitUnchanged && !typedSingle
              ? undefined
              : { ...categoryPayload, ...splitPayload, timezone }
        });
        return;
      }
      updateMutation.mutate({
        transaction_type: parsed.data.transaction_type,
        wallet_type: parsed.data.wallet_type,
        wallet_id: parsed.data.wallet_id,
        ...categoryPayload,
        amount: parsed.data.amount,
        memo: parsed.data.memo ?? null,
        transaction_date: parsed.data.transaction_date,
        ...nextMonthCashPayload,
        ...splitPayload,
        timezone
      });
    } else {
      const { category_id: _selectedCategoryId, ...createData } = parsed.data;
      createMutation.mutate({
        ...createData,
        ...categoryPayload,
        timezone,
        ...installmentPayload,
        ...nextMonthCashPayload,
        ...(appliedSplit
          ? {
              allocations: itemsToAllocationInputs(appliedSplit),
              ...(appliedDisplayName ? { split_display_name: appliedDisplayName } : {})
            }
          : {})
      });
      void runSyncQueue(queryClient);
    }
  }

  const isSaving =
    mutation.isPending || convertMutation.isPending || installmentSaveMutation.isPending || readOnly;
  const isLoading = accountsQuery.isLoading || cardsQuery.isLoading || iconsQuery.isLoading;

  const insufficientBalance = React.useMemo(() => {
    if (txType !== "EXPENSE" || walletType !== "ACCOUNT") return false;
    const acct = accountsQuery.data?.data?.items.find((a) => a.account_id === walletId);
    if (!acct || acct.current_balance === null) return false;
    const amount = amountStr ? parseInt(amountStr.replace(/,/g, ""), 10) : 0;
    if (amount <= 0) return false;
    const minAllowed = acct.allow_negative_balance ? -acct.negative_balance_limit : 0;
    const isEditingSameAccount =
      isEditMode &&
      initialData?.wallet_type === "ACCOUNT" &&
      initialData.wallet_id === acct.account_id;
    const initialDelta =
      isEditingSameAccount && initialData
        ? initialData.transaction_type === "INCOME"
          ? initialData.amount
          : -initialData.amount
        : 0;
    const baseBalance = acct.current_balance - initialDelta;
    const projectedBalance = baseBalance - amount;
    return projectedBalance < minAllowed;
  }, [txType, walletType, walletId, amountStr, accountsQuery.data, isEditMode, initialData]);

  // 카드 지갑 선택 중이거나 카드 할부 거래일 때 수입 불가
  const incomeDisabled = walletType === "CARD" || isInstallmentTx;

  // 나눠 등록(#461): 카드 지출(일시불·할부 회차)이고 온라인일 때 카테고리 행 오른쪽에 `나누기` 버튼을 표시한다.
  // 카드가 아닌 지갑·수입·자동등록 거래에는 표시하지 않는다.
  const online = networkStatus === "online";
  const splitButtonVisible =
    walletType === "CARD" &&
    walletId > 0 &&
    txType === "EXPENSE" &&
    !initialData?.auto_registered_yn &&
    !initialData?.fixed_expense_occurrence_id &&
    !readOnly &&
    online;
  const amountValue = amountStr ? parseInt(amountStr.replace(/,/g, ""), 10) : 0;
  // 항목 합계 기준: 일시불은 결제 금액, 할부는 최초 원금(이자는 나누지 않는다).
  function splitTotalFor(amount: number): number {
    return isInstallmentTx ? (initialData?.installment_info?.original_amount ?? 0) : amount;
  }
  const splitTotal = splitTotalFor(amountValue);
  const splitSumMismatch = !!appliedSplit && sumItems(appliedSplit) !== splitTotal;
  // 나눈 항목·표시 이름이 저장된 값과 같은지(바꾸지 않았으면 재분류·항목 저장을 생략한다).
  const splitUnchanged = isSameSplit(appliedSplit, savedSplit) && appliedDisplayName === savedDisplayName;
  // 오프라인에서는 나눈 항목을 저장할 수 없다. 할부는 이자만 큐에 저장하므로 항목을 바꾼 경우에만 막는다.
  const splitOnlineBlocked = isInstallmentTx
    ? !online && !splitUnchanged
    : !online && !!appliedSplit;
  // 나눈 할부의 나누기를 해제한 뒤에는 적용할 카테고리를 다시 골라야 한다.
  const installmentReleased = isInstallmentTx && !!savedSplit && !appliedSplit;

  // 필수 필드가 모두 채워지고 잔액 문제가 없을 때만 제출 가능
  const canSubmit = isInstallmentTx
    ? !isSaving &&
      !splitSumMismatch &&
      !splitOnlineBlocked &&
      !(typedSingle && !online) &&
      (!installmentReleased || hasCategory)
    : !isSaving &&
      !insufficientBalance &&
      !splitSumMismatch &&
      !splitOnlineBlocked &&
      !(typedSingle && !online) &&
      walletId > 0 &&
      hasCategory &&
      !!amountStr;

  const hiddenCategoryNames = (hiddenCategoriesQuery.data?.data?.items ?? []).map(
    (category) => category.category_name
  );

  function openSplitSheet() {
    setSplitSheetError("");
    if (!(splitTotal > 0)) {
      setErrors((e) => ({ ...e, amount: "나누기 전에 금액을 먼저 입력해주세요." }));
      return;
    }
    setShowSplitSheet(true);
  }

  function selectItemCategory(item: SplitItem) {
    if (item.newName === undefined) {
      setCategoryId(item.categoryId);
      return;
    }
    setTypedCategoryName(item.newName);
    setCategoryId(TYPED_CATEGORY_ID);
  }

  function confirmSplit(items: SplitItem[], displayName: string) {
    if (items.length === 1 && isInstallmentTx && !savedSplit) {
      // 나누지 않은 할부의 단일 카테고리 변경은 허용 여부가 정해지지 않아 항목을 2개 이상 요구한다.
      setSplitSheetError("할부는 항목을 2개 이상으로 나눠야 합니다.");
      return;
    }
    if (items.length === 1) {
      // 항목이 1개면 나눈 것이 아니라 단일 카테고리 선택과 같다.
      setAppliedSplit(null);
      setAppliedDisplayName(null);
      selectItemCategory(items[0]);
    } else {
      setAppliedSplit(items);
      setAppliedDisplayName(displayName);
      selectItemCategory(pickRepresentativeItem(items));
    }
    setErrors((e) => ({ ...e, category_id: "", amount: "" }));
    setShowSplitSheet(false);
  }

  const toggleBase =
    "flex-1 min-h-11 rounded-xl text-sm font-semibold transition border focus:outline-none";
  const activeToggle =
    "bg-[var(--color-primary)] border-[var(--color-primary)] text-[var(--color-text-primary)]";
  const inactiveToggle =
    "bg-[var(--color-bg-card)] border-[var(--color-border-primary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-secondary)]";
  const disabledToggle =
    "bg-[var(--color-bg-card)] border-[var(--color-border-primary)] text-[var(--color-text-caption)] opacity-40 cursor-not-allowed";

  return (
    <>
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      {/* 미래 할부 안내 */}
      {futureInstallment && (
        <div className="rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] px-4 py-3">
          <p className="text-xs text-[var(--color-text-secondary)]">
            미래 예정 할부 항목입니다. <span className="font-medium text-[var(--color-text-primary)]">이자와 메모만 수정</span>할 수 있습니다.
          </p>
        </div>
      )}

      {/* 거래 유형 */}
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-text-secondary)]">거래 유형</p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isSaving || futureInstallment}
            className={`${toggleBase} ${futureInstallment || txType === "EXPENSE" ? activeToggle : inactiveToggle} ${futureInstallment ? "opacity-50 cursor-not-allowed" : ""}`}
            onClick={() => !futureInstallment && handleTxTypeChange("EXPENSE")}
          >
            지출
          </button>
          <button
            type="button"
            disabled={isSaving || incomeDisabled || futureInstallment}
            className={`${toggleBase} ${incomeDisabled || futureInstallment ? disabledToggle : txType === "INCOME" ? activeToggle : inactiveToggle}`}
            onClick={() => !incomeDisabled && !futureInstallment && handleTxTypeChange("INCOME")}
          >
            수입
          </button>
        </div>
      </div>

      {/* 금액 / 원금+이자 */}
      {isInstallmentTx ? (
        <>
          {/* 원금 — 읽기 전용 */}
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-[var(--color-text-secondary)]">원금 (월 납부)</p>
            <div className="flex min-h-11 items-center rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] px-3 py-2 opacity-50 cursor-not-allowed">
              <span className="text-sm text-[var(--color-text-primary)]">
                {initialData ? initialData.amount.toLocaleString("ko-KR") : "0"}원
              </span>
            </div>
          </div>
          {/* 이자 — 편집 가능 */}
          <Input
            label="이자"
            name="interest"
            type="text"
            placeholder="0"
            value={interestStr}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9]/g, "");
              setInterestStr(raw ? parseInt(raw, 10).toLocaleString("ko-KR") : "");
              setErrors((err) => ({ ...err, interest: "" }));
            }}
            onKeyDown={(e) => {
              if (e.key === "." || e.key === ",") e.preventDefault();
            }}
            error={errors.interest}
            disabled={isSaving}
            {...numericFieldProps}
          />
        </>
      ) : (
        <Input
          label="금액"
          name="amount"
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
          disabled={isSaving}
          {...numericFieldProps}
        />
      )}

      {/* 카드할부 개월수 (등록 시 신규 / 편집 시 비할부 카드 지출만 전환 가능) */}
      {txType === "EXPENSE" && walletType === "CARD" && (!isEditMode || (!isInstallmentTx && isEditMode)) && (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="installment_months"
            className="text-sm font-medium text-[var(--color-text-secondary)]"
          >
            할부 개월수
          </label>
          <div className="relative">
            <select
              id="installment_months"
              value={installmentMonthsStr}
              onChange={(e) => {
                setInstallmentMonthsStr(e.target.value);
                setErrors((err) => ({ ...err, installment_months: "" }));
              }}
              disabled={isSaving}
              className="w-full appearance-none min-h-11 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 py-2 pr-9 text-base text-[var(--color-text-primary)] transition focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-soft)] disabled:opacity-50"
            >
              <option value="">{isEditMode ? "할부 전환 안함" : "일시불"}</option>
              {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                <option key={n} value={String(n)}>
                  {n}개월
                </option>
              ))}
            </select>
            <ChevronDown
              size={16}
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]"
            />
          </div>
          {errors.installment_months && (
            <p className="text-xs text-[var(--color-danger)]">{errors.installment_months}</p>
          )}
          {isEditMode && installmentMonthsStr && (
            <p className="text-xs text-[var(--color-text-secondary)]">
              현재 거래가 {installmentMonthsStr}개월 할부로 전환됩니다. 원래 거래는 삭제됩니다.
            </p>
          )}
        </div>
      )}

      {/* 날짜 */}
      <Input
        label="날짜"
        name="transaction_date"
        type="date"
        value={date}
        max={today}
        onChange={(e) => {
          setDate(e.target.value);
          setErrors((err) => ({ ...err, transaction_date: "" }));
        }}
        error={errors.transaction_date}
        disabled={isSaving || isInstallmentTx}
      />

      {/* 지갑 드롭다운 */}
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-text-secondary)]">지갑</p>
        {txType === "INCOME" && (
          <p className="text-xs text-[var(--color-text-secondary)]">
            수입 거래는 계좌만 선택 가능합니다.
          </p>
        )}
        <IconDropdown
          options={walletOptions}
          value={walletKey || undefined}
          placeholder={isLoading ? "불러오는 중..." : "지갑 선택"}
          onChange={handleWalletSelect}
          error={errors.wallet_id || errors.wallet_type}
          iconMap={iconMap}
          disabled={isSaving || isLoading || isInstallmentTx || isWalletLocked}
        />
        {isInstallmentTx && (
          <p className="text-xs text-[var(--color-text-secondary)]">
            할부 거래는 결제 수단을 변경할 수 없습니다. 전체 삭제 후 다시 등록해 주세요.
          </p>
        )}
        {isWalletLocked && (
          <p className="text-xs text-[var(--color-text-secondary)]">
            이 지갑에서 진입해 지갑이 고정되어 있습니다.
          </p>
        )}
        {walletType === "ACCOUNT" &&
          walletId > 0 &&
          (() => {
            const acct = accountsQuery.data?.data?.items?.find((a) => a.account_id === walletId);
            if (!acct && accountsQuery.isFetching) {
              return (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  현재 잔액을 새로 불러오는 중...
                </p>
              );
            }
            if (!acct || acct.current_balance === null) return null;
            const amount = amountStr ? parseInt(amountStr.replace(/,/g, ""), 10) : 0;
            const minAllowed = acct.allow_negative_balance ? -acct.negative_balance_limit : 0;
            const isEditingSameAccount =
              isEditMode &&
              initialData?.wallet_type === "ACCOUNT" &&
              initialData.wallet_id === acct.account_id;
            const initialDelta =
              isEditingSameAccount && initialData
                ? initialData.transaction_type === "INCOME"
                  ? initialData.amount
                  : -initialData.amount
                : 0;
            const baseBalance = acct.current_balance - initialDelta;
            const nextDelta = txType === "INCOME" ? amount : -amount;
            const projectedBalance = baseBalance + nextDelta;
            const isInsufficient =
              txType === "EXPENSE" && amount > 0 && projectedBalance < minAllowed;
            const remainingMinusLimit = acct.allow_negative_balance
              ? Math.max(0, acct.negative_balance_limit + Math.min(projectedBalance, 0))
              : null;
            const textColor = isInsufficient
              ? "text-[var(--color-danger)]"
              : "text-[var(--color-text-secondary)]";
            return (
              <div className="flex flex-col gap-0.5 mt-0.5">
                <p className={`text-xs ${textColor}`}>
                  현재 잔액: {projectedBalance.toLocaleString()}원
                  {accountsQuery.isFetching && " / 갱신 중"}
                  {isInsufficient && " - 잔액/한도를 초과합니다"}
                </p>
                {acct.allow_negative_balance && remainingMinusLimit !== null && (
                  <p className={`text-xs ${textColor}`}>
                    마이너스 한도: {remainingMinusLimit.toLocaleString()}원
                  </p>
                )}
              </div>
            );
          })()}
      </div>

      {/* 카테고리 드롭다운 + 나누기(#461). 나눈 상태에서는 대표 카테고리와 항목 수(예: "식비 외 2")를 표시한다 */}
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-text-secondary)]">카테고리</p>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {appliedSplit ? (
              <div
                data-testid="split-summary"
                className="flex min-h-11 items-center rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 py-2 text-sm text-[var(--color-text-primary)]"
              >
                {formatSplitSummary(appliedSplit, appliedDisplayName, categoryNameOf)}
              </div>
            ) : (
              <IconDropdown
                options={categoryDropdownOptions}
                value={categoryId || undefined}
                placeholder={categoriesQuery.isLoading ? "불러오는 중..." : "카테고리 선택"}
                onChange={(opt) => {
                  setCategoryId(Number(opt.id));
                  setErrors((e) => ({ ...e, category_id: "" }));
                }}
                error={errors.category_id}
                iconMap={iconMap}
                disabled={
                  isSaving || categoriesQuery.isLoading || (isInstallmentTx && !installmentReleased)
                }
              />
            )}
          </div>
          {splitButtonVisible && (
            <button
              type="button"
              onClick={openSplitSheet}
              disabled={isSaving}
              className="min-h-11 shrink-0 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] px-3 text-sm font-semibold text-[var(--color-text-secondary)] transition hover:bg-[var(--color-primary-soft)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              나누기
            </button>
          )}
        </div>
        {appliedSplit && splitSumMismatch && (
          <p className="text-xs text-[var(--color-danger)]">{SPLIT_SUM_MISMATCH_MESSAGE}</p>
        )}
        {splitOnlineBlocked && (
          <p className="text-xs text-[var(--color-text-secondary)]">{SPLIT_ONLINE_ONLY_MESSAGE}</p>
        )}
        {typedSingle && !online && (
          <p className="text-xs text-[var(--color-text-secondary)]">{TYPED_ONLINE_ONLY_MESSAGE}</p>
        )}
      </div>

      {/* 메모 */}
      <Input
        label="메모 (선택)"
        name="memo"
        type="text"
        placeholder="메모를 입력해주세요."
        value={memo}
        onChange={(e) => setMemo(e.target.value)}
        error={errors.memo}
        disabled={isSaving}
        maxLength={200}
        autoComplete="off"
        {...KOREAN_TEXT_INPUT_PROPS}
      />

      {/* n월 현금 동일 사용 (계좌 지출만) */}
      {nextMonthCashEligible && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-input)] px-3 py-2">
          <input
            type="checkbox"
            name="next_month_cash_yn"
            checked={nextMonthCash}
            onChange={(e) => setNextMonthCash(e.target.checked)}
            disabled={isSaving}
            className="h-5 w-5 shrink-0 accent-[var(--color-primary)]"
          />
          <span className="text-sm font-medium text-[var(--color-text-primary)]">
            {date ? `${getNextMonthNumber(date)}월 현금 동일 사용` : "다음 달 현금 동일 사용"}
          </span>
        </label>
      )}

      {/* API 에러 */}
      {apiError && (
        <div
          className="rounded-xl border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-4 py-3 text-sm text-[var(--color-danger)]"
          role="alert"
        >
          {apiError}
        </div>
      )}

      {!readOnly && (
        <Button type="submit" disabled={!canSubmit} className="mt-2">
          {mutation.isPending ? "저장 중..." : isEditMode ? "수정 완료" : "거래 등록"}
        </Button>
      )}
    </form>

    {showSplitSheet && (
      <CategorySplitSheet
        totalLabel={isInstallmentInput ? "나눌 금액" : "결제 총액"}
        totalAmount={splitTotal}
        categoryOptions={splitCategoryOptions}
        appliedItems={appliedSplit}
        firstRowCategoryId={categoryId > 0 ? categoryId : 0}
        firstRowNewName={typedSingle ? typedCategoryName : undefined}
        hiddenCategoryNames={hiddenCategoryNames}
        displayNameDefault={hasCategory ? categoryNameOf(categoryId) : FALLBACK_SPLIT_DISPLAY_NAME}
        appliedDisplayName={appliedDisplayName}
        canRelease={!!appliedSplit}
        errorMessage={splitSheetError}
        onConfirm={confirmSplit}
        onRelease={() => {
          resetSplit();
          setShowSplitSheet(false);
        }}
        onClose={() => setShowSplitSheet(false)}
      />
    )}

    {pendingReset && (
      <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 px-4 pb-8 sm:items-center sm:pb-0">
        <section
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="split-reset-title"
          aria-describedby="split-reset-message"
          className="w-full max-w-[400px] rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-card)] p-6 shadow-xl"
        >
          <h2 id="split-reset-title" className="mb-2 text-base font-bold text-[var(--color-text-primary)]">
            나눈 항목 초기화
          </h2>
          <p id="split-reset-message" className="mb-4 text-sm text-[var(--color-text-secondary)]">
            {SPLIT_RESET_WARNING}
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setPendingReset(null)}
              className="min-h-11 flex-1 rounded-xl border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] text-sm font-medium text-[var(--color-text-secondary)]"
            >
              취소
            </button>
            <button
              type="button"
              onClick={confirmPendingReset}
              className="min-h-11 flex-1 rounded-xl bg-[var(--color-primary)] text-sm font-semibold text-[var(--color-text-primary)]"
            >
              확인
            </button>
          </div>
        </section>
      </div>
    )}
    </>
  );
};
