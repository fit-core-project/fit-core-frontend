import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import routineApiClient from "@/lib/api/routine/routineApiClient"
import { installLegacyDemoSession, removeSession, unauthorized } from "../fixtures/legacyDemoSession"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn() } }))

const payload = {
    targetWorkoutDate: "2026-11-17",
    finalRoutinePayload: { routineBlocks: [] },
    acceptedWithoutEdits: true,
    userEditSummary: [],
}

describe("saved routines in a leftover demo session", () => {
    let session: ReturnType<typeof installLegacyDemoSession>

    beforeEach(() => {
        session = installLegacyDemoSession()
        for (const method of ["get", "post"] as const) vi.mocked(AxiosController[method]).mockRejectedValue(unauthorized())
    })
    afterEach(() => {
        vi.resetAllMocks()
        removeSession()
    })

    it.each([
        ["list", () => routineApiClient.getMyFinals(0, 1), "get"],
        ["detail", () => routineApiClient.getFinal("demo-final-1"), "get"],
        ["finalize", () => routineApiClient.finalize("demo-draft-1", payload), "post"],
        ["manual draft", () => routineApiClient.createManualDraft("새 루틴"), "post"],
        ["generate", () => routineApiClient.generate({} as Parameters<typeof routineApiClient.generate>[0]), "post"],
    ] as const)("%s asks the server and never answers from the browser", async (_name, call, method) => {
        await expect(call()).rejects.toMatchObject({ response: { status: 401 } })
        expect(AxiosController[method]).toHaveBeenCalledTimes(1)
        expect(session.untouched()).toBe(true)
    })
})
