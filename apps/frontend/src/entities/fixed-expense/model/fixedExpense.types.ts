import type { ApiResponse } from "../../icon/model/icon.types";

// 카드 고정지출 자동등록 항목(거래API.md 카드 고정지출 관리 API, #462).
export type AutoItemStatus = "ACTIVE" | "PAUSED" | "REMOVED";

/** 이번 달 상태(등록됨 / 등록 안 됨 / 등록 예정). 저장하지 않고 서버가 조회 시점에 계산한다. */
export type AutoItemMonthStatus = "REGISTERED" | "NOT_REGISTERED" | "SCHEDULED";

export interface AutoItem {
  auto_item_id: number;
  name: string;
  card_id: number;
  card_name: string;
  category_id: number;
  category_name: string;
  amount: number;
  payment_day: number;
  memo: string | null;
  status: AutoItemStatus;
  first_target_month: string;
  source_transaction_id: number | null;
  /** 이번 달 거래 내역에서 등록 예정 대상 월 `YYYY-MM`. 직접 추가한 항목은 null. 등록 예정 표시 전용 */
  pending_month: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutoItemListItem extends AutoItem {
  month_status: AutoItemMonthStatus;
  scheduled_date: string;
  occurrence_id: number | null;
  origin: "SCHEDULER" | "MANUAL" | null;
  transaction_id: number | null;
  transaction_date: string | null;
  /** 자동등록 거래 표시(✔️) */
  auto_registered_yn: boolean;
  is_scheduled: boolean;
}

export interface AutoItemListData {
  target_month: string;
  items: AutoItemListItem[];
}

export interface CreateAutoItemRequest {
  name: string;
  card_id: number;
  category_id: number;
  amount: number;
  payment_day: number;
  memo?: string;
}

export interface UpdateAutoItemRequest {
  name?: string;
  card_id?: number;
  category_id?: number;
  amount?: number;
  payment_day?: number;
  memo?: string | null;
}

export interface ImportAutoItemsRequest {
  items: { source_transaction_id: number; name?: string; payment_day?: number }[];
}

/** 이번 달 거래에서 가져오기 후보(읽기 전용). */
export interface ConversionCandidate {
  source_transaction_id: number;
  card_id: number;
  card_name: string;
  category_id: number;
  category_name: string;
  amount: number;
  memo: string | null;
  transaction_date: string;
  category_split_yn: boolean;
}

export interface ConversionCandidateListData {
  items: ConversionCandidate[];
}

export interface RegisterAutoItemResult {
  occurrence_id: number;
  auto_item_id: number;
  target_month: string;
  scheduled_date: string;
  origin: "MANUAL";
  transaction_id: number;
  transaction_date: string;
}

export interface MoveScheduledDateResult {
  occurrence_id: number;
  transaction_id: number;
  transaction_date: string;
  target_month: string;
  is_scheduled: boolean;
}

export type { ApiResponse };
