import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import finalizeRequest from "@/docs/ops/golden-examples/finalize.request.golden.json"
import finalizeResponse from "@/docs/ops/golden-examples/finalize.response.golden.json"
import workoutRequest from "@/docs/ops/golden-examples/workout-save.request.golden.json"
import workoutResponse from "@/docs/ops/golden-examples/workout-save.response.golden.json"
import routineApiClient from "@/lib/api/routine/routineApiClient"
import AxiosController from "@/lib/axios/AxiosController"
import type { WorkoutSessionResponse } from "@/types/project"
import { isSameWorkout, isWorkoutSaved } from "@/utils/workoutSaveCheck"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn() } }))

/*
 * A saved record the lookup does not recognise is sent a second time, so the comparison is held against the contract's
 * own request and response samples, not against an echo of the request.
 */
const get = vi.mocked(AxiosController.get)
const storage = new Map<string, string>()

beforeEach(() => {
    storage.clear()
    vi.stubGlobal("localStorage", { setItem: (key: string, value: string) => void storage.set(key, value) })
})
afterEach(() => {
    vi.unstubAllGlobals()
    get.mockReset()
})

describe("the contract's saved workout", () => {
    const session = workoutResponse as unknown as WorkoutSessionResponse

    it("is recognised from the request that wrote it", async () => {
        expect(isSameWorkout(workoutRequest, session)).toBe(true)
        get.mockResolvedValueOnce({ content: [session], last: true })
        await expect(isWorkoutSaved(workoutRequest)).resolves.toBe(true)
    })

    it("is not taken for a workout with another weight", () => {
        const [first, ...rest] = workoutRequest.sets
        expect(isSameWorkout({ ...workoutRequest, sets: [{ ...first, weightKg: 65 }, ...rest] }, session)).toBe(false)
    })

    it("stops at older days, and never guesses from an unreadable answer", async () => {
        get.mockResolvedValueOnce({ content: [{ ...session, workoutDate: "2026-05-13" }], last: false })
        await expect(isWorkoutSaved(workoutRequest)).resolves.toBe(false)
        expect(get).toHaveBeenCalledTimes(1)
        get.mockResolvedValueOnce({ message: "ok" })
        await expect(isWorkoutSaved(workoutRequest)).rejects.toThrow()
    })
})

describe("the contract's saved routine", () => {
    const { routineDraftId, routineFinalId } = finalizeResponse

    it("is recognised from the request that wrote it, for the same draft only", async () => {
        get.mockResolvedValue({ content: [finalizeResponse] })
        await expect(routineApiClient.findFinalized(routineDraftId, finalizeRequest)).resolves.toBe(routineFinalId)
        expect(storage.get("fitcore_split_label")).toBe("push")
        await expect(routineApiClient.findFinalized("another-draft", finalizeRequest)).resolves.toBeNull()
    })

    it("never guesses from an unreadable answer", async () => {
        get.mockResolvedValueOnce({ message: "ok" })
        await expect(routineApiClient.findFinalized(routineDraftId, finalizeRequest)).rejects.toThrow()
    })
})
