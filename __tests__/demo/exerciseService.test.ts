import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { installLegacyDemoSession, removeSession, unauthorized } from "../fixtures/legacyDemoSession"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn() } }))

describe("exercise and condition data", () => {
    beforeEach(() => {
        vi.resetModules()
        // The old build-time switch for made-up data must have no effect either.
        vi.stubEnv("NEXT_PUBLIC_DATA_SOURCE", "mock")
        installLegacyDemoSession()
    })
    afterEach(() => {
        vi.resetAllMocks()
        vi.unstubAllEnvs()
        removeSession()
    })

    it("comes from the server only, even in a leftover demo session", async () => {
        const { getExerciseCatalog, getRecentRecord } = await import("@/services/exerciseService")
        const { getUserCondition, getUserPainProfile, getUserPreferences } = await import("@/services/userDataService")
        vi.mocked(AxiosController.get).mockRejectedValue(unauthorized())
        for (const load of [getExerciseCatalog, () => getRecentRecord("ex_1"), getUserCondition, getUserPainProfile, getUserPreferences]) {
            await expect(load()).rejects.toMatchObject({ response: { status: 401 } })
        }
        expect(vi.mocked(AxiosController.get).mock.calls.map(([url]) => url)).toEqual([
            "/api/exercises/catalog",
            "/api/exercises/ex_1/recent-record",
            "/api/users/condition",
            "/api/users/condition",
            "/api/users/preferences",
        ])
    })

    it("treats only a 404 as an exercise without a record", async () => {
        const { getRecentRecord } = await import("@/services/exerciseService")
        vi.mocked(AxiosController.get).mockRejectedValueOnce({ response: { status: 404 } })
        await expect(getRecentRecord("ex_1")).resolves.toBeNull()
    })
})
