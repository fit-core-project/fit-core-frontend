import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { installLegacyDemoSession, removeSession } from "../fixtures/legacyDemoSession"

const AI_URLS = ["/api/ai/parse-diet", "/api/ai/supplement-chat", "/api/ai/stt", "/api/routines/generate"]

describe("AI from a leftover demo session", () => {
    let session: ReturnType<typeof installLegacyDemoSession>

    beforeEach(() => {
        vi.resetModules()
        session = installLegacyDemoSession()
    })
    afterEach(removeSession)

    it.each(AI_URLS)("refuses %s with no made-up answer and nothing sent", async (url) => {
        const { default: AxiosController } = await import("@/lib/axios/AxiosController")
        const { AiAccessError } = await import("@/lib/axios/paidAccess")
        const send = vi.fn()
        AxiosController.defaults.adapter = send
        await expect(AxiosController.post(url, { text: "점심에 제육볶음" })).rejects.toBeInstanceOf(AiAccessError)
        expect(send).not.toHaveBeenCalled()
        expect(session.store.has("fitcore_demo_mode")).toBe(false)
    })

    it("does not open an example routine through the routine client", async () => {
        const { default: AxiosController } = await import("@/lib/axios/AxiosController")
        const { default: routineApiClient } = await import("@/lib/api/routine/routineApiClient")
        const { AiAccessError } = await import("@/lib/axios/paidAccess")
        const send = vi.fn()
        AxiosController.defaults.adapter = send
        await expect(routineApiClient.generate({} as Parameters<typeof routineApiClient.generate>[0])).rejects.toBeInstanceOf(AiAccessError)
        expect(send).not.toHaveBeenCalled()
        expect(session.store.has("fitcore_demo_mode")).toBe(false)
    })
})
