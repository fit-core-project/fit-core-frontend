import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import programApiClient from "@/lib/api/program/programApiClient"
import { installLegacyDemoSession, removeSession, unauthorized } from "../fixtures/legacyDemoSession"

vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const request = { name: "PPL", routineFinalIds: ["a", "b"] }

describe("programs in a leftover demo session", () => {
    let session: ReturnType<typeof installLegacyDemoSession>

    beforeEach(() => {
        session = installLegacyDemoSession()
        for (const method of ["get", "post", "patch", "delete"] as const) vi.mocked(AxiosController[method]).mockRejectedValue(unauthorized())
    })
    afterEach(() => {
        vi.resetAllMocks()
        removeSession()
    })

    it.each([
        ["list", () => programApiClient.getPrograms(), "get"],
        ["active", () => programApiClient.getActiveProgram(), "get"],
        ["detail", () => programApiClient.getProgram("demo-program-1"), "get"],
        ["create", () => programApiClient.createProgram(request), "post"],
        ["rename", () => programApiClient.updateProgram("demo-program-1", { name: "x" }), "patch"],
        ["activate", () => programApiClient.activateProgram("demo-program-1"), "patch"],
        ["archive", () => programApiClient.archiveProgram("demo-program-1"), "delete"],
        ["delete", () => programApiClient.deleteProgramPermanently("demo-program-1"), "delete"],
    ] as const)("%s asks the server and fails with it", async (_name, call, method) => {
        await expect(call()).rejects.toMatchObject({ response: { status: 401 } })
        expect(AxiosController[method]).toHaveBeenCalledTimes(1)
        expect(session.untouched()).toBe(true)
    })
})
