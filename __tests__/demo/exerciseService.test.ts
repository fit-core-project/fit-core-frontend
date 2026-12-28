import { afterEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { getExerciseCatalog, getRecentRecord } from "@/services/exerciseService"
import { isDemoMode } from "@/utils/demoMode"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn() } }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: vi.fn() }))

describe("demo exercise editing", () => {
    afterEach(() => vi.clearAllMocks())

    it("uses local exercise ids and never loads an account's history", async () => {
        vi.mocked(isDemoMode).mockReturnValue(true)
        const catalog = await getExerciseCatalog()
        expect(catalog).toContainEqual(expect.objectContaining({ id: "ex_1", nameKr: "벤치프레스" }))
        expect(await getRecentRecord("ex_1")).toBeNull()
        expect(AxiosController.get).not.toHaveBeenCalled()
    })
})
