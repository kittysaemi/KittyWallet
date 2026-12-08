import type { ApiResponse } from "../../icon/model/icon.types";

export interface TransactionItem {
  transaction_id: number;
  wallet_type: "ACCOUNT" | "CARD";
  wallet_id: number;
  wallet_name: string;
  wallet_deleted: boolean;
  category_id: number;
  category_name: string;
  transaction_type: "INCOME" | "EXPENSE";
  amount: number;
  interest?: number;
  memo: string | null;
  transaction_date: string;
  /** "n월 현금 동일 사용" 체크 여부. 계좌 지출 거래에서만 true일 수 있다. */
  next_month_cash_yn?: boolean;
  /** "고정지출" 체크 여부. 카드 일시불 지출 거래에서만 true일 수 있다. */
  fixed_expense_yn?: boolean;
  /** 카드 고정지출 예약 작업이 자동으로 만든 거래인지 여부. */
  auto_registered_yn?: boolean;
  /**
   * 카드 결제 나눠 등록 여부(#461). true이면 category_id·category_name은 대표 카테고리이고
   * 항목은 거래 상세의 allocations로 조회한다. 할부 회차는 소속 할부의 나눔 여부이다.
   */
  category_split_yn?: boolean;
  /**
   * 나눈 결제의 표시 이름(#461). 나눈 결제의 카테고리 자리에 그대로 표시한다("외 N" 없음).
   * 나누지 않은 결제와 표시 이름이 없는 기존 나눔 데이터는 null이며 대표 카테고리명(category_name)을 표시한다.
   */
  split_display_name?: string | null;
  /** 예정 거래 여부. 거래일이 오늘(사용자 timezone 기준) 이후인 할부가 아닌 거래이면 true(#462). */
  is_scheduled?: boolean;
  /** 이 거래가 연결된 자동등록 항목 월별 기록 ID. 자동등록 항목 연결 거래가 아니면 null. 예정 거래 날짜 이동에 쓴다(#462). */
  fixed_expense_occurrence_id?: number | null;
  /** 연결된 월별 기록의 원래 대상 월("YYYY-MM"). 상세 화면의 "N월분" 표시용(#462). */
  fixed_expense_target_month?: string | null;
  created_at: string;
  updated_at: string;
  installment_id?: number | null;
  installment_seq?: number | null;
  installment_total_count?: number | null;
  installment_original_amount?: number | null;
  /** 계좌이동으로 등록된 거래의 짝을 연결하는 값. 백엔드 API(#389) 배포 전까지는 항상 없음. */
  transfer_group_id?: string | null;
}

export interface InstallmentItem {
  transaction_id: number;
  installment_seq: number;
  amount: number;
  interest?: number;
  transaction_date: string;
}

export interface InstallmentInfo {
  original_amount: number;
  current_total_amount: number;
  remaining_amount: number;
  total_interest?: number;
  installment_months: number;
  purchase_date: string;
  installment_items: InstallmentItem[];
}

/** 나눠 등록 항목(#461). 독립 거래가 아니며 거래 상세에서만 내려온다. */
export interface TransactionAllocation {
  category_id: number;
  category_name: string;
  icon_id: number | null;
  amount: number;
  item_name: string | null;
  sort_order: number;
}

/** 나눠 등록 항목 요청(#461). 배열 순서가 표시 순서이다. */
export interface AllocationInput {
  /** category_name(직접 입력)과 둘 중 하나만 보낸다. */
  category_id?: number;
  category_name?: string;
  amount: number;
  item_name?: string;
}

export interface TransactionDetailItem extends TransactionItem {
  installment_info?: InstallmentInfo | null;
  /** 나눠 등록 항목(sort_order 오름차순). 나누지 않은 결제는 빈 배열이다. */
  allocations?: TransactionAllocation[];
}

export interface TransactionListData {
  items: TransactionItem[];
  page: number;
  limit: number;
  total_count: number;
  period_summary?: { total_expense: number } | null;
}

export interface CreateTransactionRequest {
  wallet_type: "ACCOUNT" | "CARD";
  wallet_id: number;
  /** allocations를 보내면 선택 사항이며 서버가 대표 카테고리를 정한다. */
  category_id?: number;
  /** 직접 입력 카테고리명(#461). category_id 대신 보낸다. */
  category_name?: string;
  transaction_type: "INCOME" | "EXPENSE";
  amount: number;
  memo?: string;
  transaction_date: string;
  timezone?: string;
  installment?: { installment_months: number };
  next_month_cash_yn?: boolean;
  fixed_expense_yn?: boolean;
  /** 카드 결제 나눠 등록 항목(#461). 온라인 전용이며 Sync Queue payload에는 넣지 않는다. */
  allocations?: AllocationInput[];
  /** 나눈 결제 표시 이름(#461). allocations와 함께 보낸다. */
  split_display_name?: string;
}

export interface CreateTransactionResult {
  transaction_id: number;
  category_split_yn?: boolean;
  split_display_name?: string | null;
  updated_at: string;
  synced_at: string | null;
  installment_id?: number;
  transactions?: InstallmentItem[];
}

export interface UpdateTransactionRequest {
  wallet_type?: "ACCOUNT" | "CARD";
  wallet_id?: number;
  category_id?: number;
  /** 직접 입력 카테고리명(#461). category_id 대신 보낸다. */
  category_name?: string;
  transaction_type?: "INCOME" | "EXPENSE";
  amount?: number;
  interest?: number;
  memo?: string | null;
  transaction_date?: string;
  next_month_cash_yn?: boolean;
  fixed_expense_yn?: boolean;
  timezone?: string;
  /**
   * 나눠 등록 항목(#461). 배열이면 전체 교체, null이면 나눔 해제(category_id를 함께 보낸다),
   * 미전달이면 기존 항목 유지. 온라인 전용이며 Sync Queue payload에는 넣지 않는다.
   */
  allocations?: AllocationInput[] | null;
  /** 나눈 결제 표시 이름(#461). allocations 배열과 함께 보낼 때만 반영된다(null 해제 시 서버가 삭제). */
  split_display_name?: string;
}

export interface UpdateTransactionResult {
  transaction_id: number;
  wallet_type: string;
  wallet_id: number;
  transaction_type: string;
  amount: number;
  transaction_date: string;
  category_split_yn?: boolean;
  updated_at: string;
}

/** 할부 재분류 요청(#461). allocations가 null이면 나눔 해제이며 category_id가 필요하다. */
export interface ReclassifyInstallmentRequest {
  allocations: AllocationInput[] | null;
  category_id?: number;
  /** 직접 입력 카테고리명(#461). category_id 대신 보낸다. */
  category_name?: string;
  /** 나눈 할부 표시 이름(#461). 나눔 해제 시 서버가 삭제한다. */
  split_display_name?: string;
}

export interface ReclassifyInstallmentResult {
  installment_id: number;
  category_split_yn: boolean;
  split_display_name?: string | null;
  allocations: TransactionAllocation[];
  updated_at: string;
}

export interface DeleteTransactionResult {
  transaction_id: number;
  deleted_yn: boolean;
  updated_at: string;
}

export interface TransactionListParams {
  start_date?: string;
  end_date?: string;
  keyword?: string;
  wallet_type?: string;
  wallet_id?: number;
  category_id?: number;
  // 다중 선택 필터(#353). 쉼표 구분 문자열로 보낸다.
  // - category_ids: "1,2,3"
  // - wallet_ids: "ACCOUNT:1,CARD:2" (지갑은 유형+ID 쌍으로만 식별된다)
  // 단일 값 파라미터(category_id/wallet_type/wallet_id)도 계속 지원되므로, 지갑별 거래내역이나
  // 검색처럼 하나만 지정하는 화면은 기존 파라미터를 그대로 쓰면 된다.
  category_ids?: string;
  wallet_ids?: string;
  // 할부 거래(installment_id가 있는 거래)를 목록에서 제외한다.
  exclude_installment?: boolean;
  // 거래일이 오늘 이후인 자동등록 예정 거래(#462)를 목록·건수·페이지에 포함한다. 전체·지갑별 거래내역이 true로 호출한다.
  include_scheduled?: boolean;
  transaction_type?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export interface ConvertToInstallmentRequest {
  installment_months: number;
  timezone?: string;
}

export interface CreateTransferRequest {
  from_account_id: number;
  to_account_id: number;
  amount: number;
  transaction_date: string;
  memo?: string;
  /** 보내는 쪽 거래의 "n월 현금 동일 사용" 체크 여부 */
  next_month_cash_yn?: boolean;
  timezone?: string;
}

export interface UpdateTransferRequest {
  from_account_id?: number;
  to_account_id?: number;
  amount?: number;
  transaction_date?: string;
  memo?: string | null;
  next_month_cash_yn?: boolean;
  timezone?: string;
}

export interface TransferResult {
  transfer_group_id: string;
  from_transaction_id: number;
  to_transaction_id: number;
  from_account_id: number;
  from_account_name: string;
  from_account_deleted: boolean;
  to_account_id: number;
  to_account_name: string;
  to_account_deleted: boolean;
  amount: number;
  transaction_date: string;
  /** 보내는 쪽 거래의 "n월 현금 동일 사용" 체크 여부 */
  next_month_cash_yn?: boolean;
  updated_at: string;
}

export type { ApiResponse };
