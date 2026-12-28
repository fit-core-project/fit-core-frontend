import { getRecentRecord } from "@/services/exerciseService"
import type { RecentRecord } from "@/services/mockDataFactory"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"

let cache = new WeakMap<object, Map<string, Promise<RecentRecord | null>>>()

/**
 * Last recorded set for an exercise, fetched once per exercise per page load.
 * Any failure resolves to null (the hint is optional). Skipped in demo mode: there is no backend,
 * and a 401 would make the axios interceptor log the user out mid-workout.
 */
export function getCachedRecentRecord(exerciseId: string): Promise<RecentRecord | null> {
    if (!exerciseId || isDemoMode()) return Promise.resolve(null)
    const owner = useAuthStore.getState().user
    if (!owner) return Promise.resolve(null)
    let requests = cache.get(owner)
    if (!requests) {
        requests = new Map()
        cache.set(owner, requests)
    }
    const hit = requests.get(exerciseId)
    if (hit) return hit
    const request = getRecentRecord(exerciseId)
        .then((record) => useAuthStore.getState().user === owner && record?.exerciseId === exerciseId ? record : null)
        .catch(() => null)
    requests.set(exerciseId, request)
    return request
}

export function clearRecentRecordCache(): void {
    cache = new WeakMap()
}
