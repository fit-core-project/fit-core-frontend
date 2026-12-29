import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import dietApiClient from "@/lib/api/diet/dietApiClient"
import nutritionTargetApiClient from "@/lib/api/nutrition/nutritionTargetApiClient"
import type { DietLogRequest, NutritionTarget } from "@/types/project"
import { installLegacyDemoSession, removeSession, unauthorized } from "../fixtures/legacyDemoSession"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const log = { logDate: "2026-11-17", mealType: "lunch", foodName: "잡곡밥", kcal: 300, source: "db" } as DietLogRequest
const target = { kcalGoal: 1800 } as NutritionTarget

describe("meals and targets in a leftover demo session", () => {
    let session: ReturnType<typeof installLegacyDemoSession>

    beforeEach(() => {
        session = installLegacyDemoSession()
        for (const method of ["get", "post", "put", "delete"] as const) vi.mocked(AxiosController[method]).mockRejectedValue(unauthorized())
    })
    afterEach(() => {
        vi.resetAllMocks()
        removeSession()
    })

    it.each([
        ["save", () => dietApiClient.save([log]), "post"],
        ["edit", () => dietApiClient.update("demo-diet-1", log), "put"],
        ["delete", () => dietApiClient.delete("demo-diet-1"), "delete"],
        ["day", () => dietApiClient.getSummary("2026-11-17"), "get"],
        ["range", () => dietApiClient.getDailySummary("2026-11-10", "2026-11-17"), "get"],
        ["read target", () => nutritionTargetApiClient.getTarget(), "get"],
        ["save target", () => nutritionTargetApiClient.saveTarget(target), "put"],
    ] as const)("%s never succeeds or stores anything without the server", async (_name, call, method) => {
        await expect(call()).rejects.toMatchObject({ response: { status: 401 } })
        expect(AxiosController[method]).toHaveBeenCalledTimes(1)
        expect(session.untouched()).toBe(true)
    })
})

describe("nutrition target", () => {
    afterEach(() => vi.resetAllMocks())

    it("reads an empty 204 as not set, not as example goals", async () => {
        vi.mocked(AxiosController.get).mockResolvedValueOnce("")
        await expect(nutritionTargetApiClient.getTarget()).resolves.toBeNull()
    })
})
