import AxiosController from "@/lib/axios/AxiosController"
import type { DietDailyAggregationResponse, DietLogRequest, DietLogResponse, DietSummaryResponse } from "@/types/project"
import { getKstToday } from "@/utils/date"

const dietApiClient = {
    save: (items: DietLogRequest[]): Promise<DietLogResponse[]> =>
        AxiosController.post<DietLogResponse[]>("/api/diet-logs", items),

    update: (id: string, req: DietLogRequest): Promise<DietLogResponse> =>
        AxiosController.put<DietLogResponse>(`/api/diet-logs/${id}`, req),

    delete: (id: string): Promise<void> => AxiosController.delete<void>(`/api/diet-logs/${id}`),

    getSummary: (date: string): Promise<DietSummaryResponse> =>
        AxiosController.get<DietSummaryResponse>(`/api/diet-logs/summary?date=${date}`),

    getToday: (): Promise<DietSummaryResponse> => dietApiClient.getSummary(getKstToday()),

    getDailySummary: (from: string, to: string): Promise<DietDailyAggregationResponse[]> =>
        AxiosController.get<DietDailyAggregationResponse[]>(`/api/diet-logs/daily-summary?from=${from}&to=${to}`),
}

export default dietApiClient
