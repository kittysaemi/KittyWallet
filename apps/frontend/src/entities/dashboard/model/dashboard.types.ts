export interface DashboardUser {
  user_id: number;
  nickname: string;
}

export interface AssetSummary {
  total_asset_amount: number;
  account_count: number;
  card_count: number;
  active_card_count: number;
  currency: string;
}

export interface SpendingSummary {
  period_type: "TODAY" | "WEEK" | "MONTH";
  start_date: string;
  end_date: string;
  income_amount: number;
  expense_amount: number;
  card_expense_amount: number;
  net_amount: number;
  transaction_count: number;
}

export interface DashboardTransaction {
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
  /** 카드 고정지출 예약 작업이 자동으로 만든 거래인지 여부. */
  auto_registered_yn?: boolean;
  /** 나눠 등록 여부(#461). 할부 회차는 소속 할부의 나눔 여부이다. */
  category_split_yn?: boolean;
  /** 나눈 결제의 표시 이름(#461). 없으면 null이며 대표 카테고리명(category_name)을 표시한다. */
  split_display_name?: string | null;
  created_at: string;
  updated_at: string;
  installment_seq?: number | null;
  installment_total_count?: number | null;
  installment_original_amount?: number | null;
}

export interface CashExpenseForecast {
  target_year: number;
  target_month: number;
  start_date: string;
  end_date: string;
  account_checked_expense_amount: number;
  card_expense_amount: number;
  total_amount: number;
}

export interface SyncSummary {
  has_pending_sync: boolean;
  pending_count: number;
  failed_count: number;
  last_synced_at: string | null;
}

export interface CachePolicy {
  cacheable: boolean;
  recommended_stale_time_seconds: number;
}

export interface DashboardData {
  user: DashboardUser;
  asset_summary: AssetSummary;
  spending_summary: SpendingSummary;
  recent_transactions: DashboardTransaction[];
  cash_expense_forecast: CashExpenseForecast;
  sync_summary: SyncSummary;
  cache_policy: CachePolicy;
}

export interface DashboardQuery {
  recent_limit?: number;
  summary_period?: "TODAY" | "WEEK" | "MONTH";
  base_date?: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  error: { code: string; message: string } | null;
}
