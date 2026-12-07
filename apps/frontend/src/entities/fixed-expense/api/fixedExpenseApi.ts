import { apiClient } from "../../../shared/api/apiClient";
import type {
  ApiResponse,
  AutoItem,
  AutoItemListData,
  AutoItemStatus,
  ConversionCandidateListData,
  CreateAutoItemRequest,
  ImportAutoItemsRequest,
  MoveScheduledDateResult,
  RegisterAutoItemResult,
  UpdateAutoItemRequest
} from "../model/fixedExpense.types";

export const FIXED_EXPENSE_AUTO_ITEMS_QUERY_KEY = ["fixed-expense", "auto-items"] as const;
export const FIXED_EXPENSE_CANDIDATES_QUERY_KEY = ["fixed-expense", "conversion-candidates"] as const;

const BASE = "/fixed-expenses";

export const fixedExpenseApi = {
  getAutoItems: async (): Promise<ApiResponse<AutoItemListData>> => {
    const res = await apiClient.get<ApiResponse<AutoItemListData>>(`${BASE}/auto-items`);
    return res.data;
  },

  createAutoItem: async (data: CreateAutoItemRequest): Promise<ApiResponse<AutoItem>> => {
    const res = await apiClient.post<ApiResponse<AutoItem>>(`${BASE}/auto-items`, data);
    return res.data;
  },

  importAutoItems: async (
    data: ImportAutoItemsRequest
  ): Promise<ApiResponse<{ items: AutoItem[] }>> => {
    const res = await apiClient.post<ApiResponse<{ items: AutoItem[] }>>(
      `${BASE}/auto-items/import`,
      data
    );
    return res.data;
  },

  updateAutoItem: async (
    id: number,
    data: UpdateAutoItemRequest
  ): Promise<ApiResponse<AutoItem>> => {
    const res = await apiClient.put<ApiResponse<AutoItem>>(`${BASE}/auto-items/${id}`, data);
    return res.data;
  },

  /** 일시중지·재개. 항목 상태만 바꾼다. */
  changeAutoItemStatus: async (
    id: number,
    status: Exclude<AutoItemStatus, "REMOVED">
  ): Promise<ApiResponse<AutoItem>> => {
    const res = await apiClient.patch<ApiResponse<AutoItem>>(`${BASE}/auto-items/${id}/status`, {
      status
    });
    return res.data;
  },

  /** 삭제(목록에서 제거). 이미 생성된 거래는 보존된다. */
  removeAutoItem: async (
    id: number
  ): Promise<ApiResponse<{ auto_item_id: number; status: "REMOVED" }>> => {
    const res = await apiClient.delete<ApiResponse<{ auto_item_id: number; status: "REMOVED" }>>(
      `${BASE}/auto-items/${id}`
    );
    return res.data;
  },

  /** 등록 버튼: 이번 달 거래 한 건을 원래 결제일로 만든다. */
  registerThisMonth: async (id: number): Promise<ApiResponse<RegisterAutoItemResult>> => {
    const res = await apiClient.post<ApiResponse<RegisterAutoItemResult>>(
      `${BASE}/auto-items/${id}/register`
    );
    return res.data;
  },

  /** 예정 거래 한 건의 거래일을 옮긴다. 자동등록 항목의 결제일은 바뀌지 않는다. */
  moveScheduledDate: async (
    occurrenceId: number,
    transactionDate: string
  ): Promise<ApiResponse<MoveScheduledDateResult>> => {
    const res = await apiClient.patch<ApiResponse<MoveScheduledDateResult>>(
      `${BASE}/occurrences/${occurrenceId}/date`,
      { transaction_date: transactionDate }
    );
    return res.data;
  },

  getConversionCandidates: async (): Promise<ApiResponse<ConversionCandidateListData>> => {
    const res = await apiClient.get<ApiResponse<ConversionCandidateListData>>(
      `${BASE}/conversion-candidates`
    );
    return res.data;
  }
};
