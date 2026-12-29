import { afterEach, expect, it, vi } from "vitest"
import { getRecentRecord } from "@/services/exerciseService"
import { useAuthStore } from "@/store/authStore"
import { clearRecentRecordCache, getCachedRecentRecord } from "@/utils/recentRecordCache"

vi.mock("@/services/exerciseService", () => ({ getRecentRecord: vi.fn() }))

afterEach(() => {
    clearRecentRecordCache()
    vi.unstubAllGlobals()
})

it("does not expose another account's exercise hints after a switch during a request", async () => {
    vi.stubGlobal("window", { localStorage: { getItem: () => null } })
    vi.stubGlobal("localStorage", { getItem: () => null })
    const identify = (email: string) => vi.spyOn(useAuthStore, "getState").mockReturnValue({
        ...useAuthStore.getState(), user: { id: null, email, role: "ROLE_USER", profileImage: null },
    })
    const first = { exerciseId: "bench", defaultWeight: 75, defaultReps: 8 }
    const second = { ...first, defaultWeight: 35 }
    vi.mocked(getRecentRecord).mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    identify("first@example.invalid")
    const pending = getCachedRecentRecord("bench")
    identify("second@example.invalid")
    expect(await pending).toBeNull()
    expect(await getCachedRecentRecord("bench")).toEqual(second)
    expect(await getCachedRecentRecord("bench")).toEqual(second)
    expect(getRecentRecord).toHaveBeenCalledTimes(2)
    vi.restoreAllMocks()
})
