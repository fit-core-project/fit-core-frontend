import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import workoutApiClient, { type WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import { installLegacyDemoSession, removeSession, unauthorized } from "../fixtures/legacyDemoSession"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const workout: WorkoutSaveRequest = {
    workoutDate: "2026-11-17",
    splitLabel: "Push",
    sourceRoutineFinalId: null,
    timeAvailableMin: 60,
    durationMin: 55,
    readinessLevel: "normal",
    currentPainAreas: [],
    currentDoms: [],
    unavailableEquipment: [],
    sets: [
        {
            exerciseOrder: 1,
            exerciseId: "ex_1",
            exerciseNameSnapshot: "벤치프레스",
            setIndex: 1,
            setType: "working",
            trackingMode: "weightReps",
            weightKg: 80,
            reps: 8,
            rir: 2,
            rpe: 8,
            isFailure: false,
            restSec: 120,
        },
    ],
}

describe("workouts and profile in a leftover demo session", () => {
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
        ["save workout", () => workoutApiClient.save(workout), "post"],
        ["recent workouts", () => workoutApiClient.getRecent(0, 14), "get"],
        ["personal records", () => workoutApiClient.getPrs(), "get"],
        ["attendance", () => workoutApiClient.getAttendance(), "get"],
        ["read profile", () => profileApiClient.getMe(), "get"],
        ["edit profile", () => profileApiClient.updateMe({ nickname: "러너" }), "put"],
        ["nickname check", () => profileApiClient.isNicknameTaken("러너"), "get"],
        ["withdraw", () => profileApiClient.withdraw(), "delete"],
    ] as const)("%s is reported as failed when the server refuses it", async (_name, call, method) => {
        await expect(call()).rejects.toMatchObject({ response: { status: 401 } })
        expect(AxiosController[method]).toHaveBeenCalledTimes(1)
        expect(session.untouched()).toBe(true)
    })
})
