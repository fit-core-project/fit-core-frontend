import type { ExerciseCatalogItem, RecentRecord } from "./mockDataFactory"
import AxiosController from "@/lib/axios/AxiosController"

export async function getExerciseCatalog(): Promise<ExerciseCatalogItem[]> {
    return AxiosController.get<ExerciseCatalogItem[]>("/api/exercises/catalog")
}

export async function getRecentRecord(exerciseId: string): Promise<RecentRecord | null> {
    try {
        return await AxiosController.get<RecentRecord>(`/api/exercises/${exerciseId}/recent-record`)
    } catch (err: unknown) {
        if ((err as { response?: { status?: number } }).response?.status === 404) return null
        throw err
    }
}
