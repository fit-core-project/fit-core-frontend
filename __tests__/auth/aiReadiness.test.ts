import { AxiosError, type InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { AI_NOT_READY_COPY, AI_READINESS_PATH, AI_READINESS_TIMEOUT_MS, readReadiness } from "@/lib/axios/aiReadiness"
import { aiBlock, isAiNotReady } from "@/lib/axios/paidAccess"
import { aiErrorMessage } from "@/utils/aiRequestError"
import { getKstToday } from "@/utils/date"
import { classifyGenerateError, fallbackReasonLabel, generateErrorCopy } from "@/utils/displayLabels"

/* The real interceptors. Only the adapter is fake, so nothing reaches a network. */

const auth = vi.hoisted(() => ({ token: null as string | null, logout: vi.fn() }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock("@/store/authStore", () => ({ useAuthStore: { getState: () => auth } }))
vi.mock("sonner", () => ({ toast: { error: toastError } }))

const BUDGET = "/api/trainer/ai-budget/me"
const ROUTINE = "/api/routines/generate"
const PREFLIGHT = [`get ${BUDGET}`, `get ${AI_READINESS_PATH}`]
const NO_CHARGE = /차감되지 않았/
const ready = { paidReady: true, readyFeatures: ["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT"] }

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: object = {}) =>
    `${encode({ alg: "none" })}.${encode({ sub: "a@example.invalid", auth: "ROLE_USER", ...claims })}.sig`

const storage = new Map<string, string>()
const login = (value: string) => {
    auth.token = value
    storage.set("auth-storage", JSON.stringify({ state: { token: value } }))
}

type Reply = { status: number; data?: unknown }
const requests: InternalAxiosRequestConfig[] = []
const sent = () => requests.map((config) => `${config.method} ${config.url}`)
let readiness: (config: InternalAxiosRequestConfig) => Reply | Promise<Reply>
let generated: () => Reply

const draft = { note: "PRIVATE" }
const generate = (signal?: AbortSignal) => AxiosController.post(ROUTINE, draft, { signal })
const failure = async (signal?: AbortSignal): Promise<unknown> => {
    try {
        await generate(signal)
    } catch (error) {
        return error
    }
    throw new Error("the request was sent")
}

beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    const localStorage = { getItem: (key: string) => storage.get(key) ?? null }
    vi.stubGlobal("localStorage", localStorage)
    vi.stubGlobal("window", { localStorage, location: { pathname: "/ai_routine/generator", search: "" }, setTimeout: vi.fn() })
    storage.clear()
    requests.length = 0
    toastError.mockClear()
    auth.logout.mockClear()
    readiness = () => ({ status: 200, data: ready })
    generated = () => ({ status: 200, data: "ok" })
    login(token())
    AxiosController.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        requests.push(config)
        const budget = {
            approved: true, enabled: true, dayKst: getKstToday(), blockReason: null,
            limits: [
                { feature: "ROUTINE", limit: 5, used: 2, remaining: 3 },
                { feature: "WORKOUT", limit: 5, used: 2, remaining: 3 },
            ],
        }
        const reply = config.url === BUDGET ? { status: 200, data: budget }
            : config.url === AI_READINESS_PATH ? await readiness(config) : generated()
        const response = { data: reply.data, status: reply.status, statusText: "", headers: {}, config }
        if (reply.status >= 400) throw new AxiosError("PRIVATE", "ERR_BAD_RESPONSE", config, {}, response)
        return response
    }
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

describe("AI readiness preflight", () => {
    it.each(["ROLE_USER", "ROLE_TRAINER", "ROLE_ADMIN"])("asks again, logged in, before every request of a %s account", async (role) => {
        login(token({ auth: role }))
        await expect(generate()).resolves.toBe("ok")
        await generate()
        expect(sent()).toEqual([...PREFLIGHT, `post ${ROUTINE}`, ...PREFLIGHT, `post ${ROUTINE}`])
        expect(requests[1].headers.Authorization).toBe(`Bearer ${auth.token}`)
        expect(requests[1].timeout).toBe(AI_READINESS_TIMEOUT_MS)
        expect(requests[1].data).toBeUndefined()
        expect(toastError).not.toHaveBeenCalled()
    })

    it.each<[string, Reply]>([
        ["paidReady false", { status: 200, data: { paidReady: false, readyFeatures: [] } }],
        ["another feature only", { status: 200, data: { paidReady: true, readyFeatures: ["DIET"] } }],
        ["a 503 AI_NOT_READY from the check itself", { status: 503, data: { code: "AI_NOT_READY" } }],
    ])("keeps the payload on the device and says nothing was counted for %s", async (_, reply) => {
        readiness = () => reply
        const error = await failure()
        expect(sent()).toEqual(PREFLIGHT)
        expect(aiBlock(error)).toBe("paidUnavailable")
        expect(isAiNotReady(error)).toBe(true)
        expect((error as Error).message).toBe(AI_NOT_READY_COPY)
        expect(toastError).toHaveBeenLastCalledWith(AI_NOT_READY_COPY, { id: "ai-not-ready" })
        expect(draft).toEqual({ note: "PRIVATE" })
    })

    it.each<[string, Reply]>([
        ["a missing field", { status: 200, data: {} }],
        ["a non-boolean", { status: 200, data: { ...ready, paidReady: "true" } }],
        ["no feature list", { status: 200, data: { paidReady: true } }],
        ["an empty answer", { status: 200, data: null }],
        ["a page instead of data", { status: 200, data: "<html></html>" }],
        ["403", { status: 403 }],
        ["500", { status: 500 }],
        ["a bare 503", { status: 503 }],
        ["AI_NOT_READY without 503", { status: 500, data: { code: "AI_NOT_READY" } }],
    ])("keeps the payload on the device without a no-charge claim for %s", async (_, reply) => {
        readiness = () => reply
        const error = await failure()
        expect(sent()).toEqual(PREFLIGHT)
        expect(aiBlock(error)).toBe("paidUnavailable")
        expect(isAiNotReady(error)).toBe(false)
        expect((error as Error).message).not.toMatch(NO_CHARGE)
        expect(toastError).not.toHaveBeenCalled()
    })

    it("makes no no-charge claim when the check cannot connect", async () => {
        readiness = (config) => {
            throw new AxiosError("PRIVATE", "ERR_NETWORK", config, {})
        }
        const error = await failure()
        expect(sent()).toEqual(PREFLIGHT)
        expect(aiBlock(error)).toBe("paidUnavailable")
        expect(isAiNotReady(error)).toBe(false)
    })

    it("still works with a server that has no readiness endpoint", async () => {
        readiness = () => ({ status: 404 })
        await expect(generate()).resolves.toBe("ok")
        expect(sent()).toEqual([...PREFLIGHT, `post ${ROUTINE}`])
    })

    it("does not hold back speech-to-text, which uses no paid model", async () => {
        readiness = () => ({ status: 200, data: { paidReady: false, readyFeatures: [] } })
        await expect(AxiosController.post("/api/ai/stt", draft)).resolves.toBe("ok")
        expect(sent()).toEqual([`get ${BUDGET}`, "post /api/ai/stt"])
    })

    it("does not log anyone out over a 401 from the readiness route", async () => {
        readiness = () => ({ status: 401 })
        expect(isAiNotReady(await failure())).toBe(false)
        expect(sent()).toEqual(PREFLIGHT)
        expect(auth.logout).not.toHaveBeenCalled()
    })

    it.each<[string, Reply]>([
        ["ready", { status: 200, data: ready }],
        ["not ready", { status: 200, data: { paidReady: false, readyFeatures: [] } }],
        ["an older server", { status: 404 }],
    ])("sends nothing when the account changes during the check: %s", async (_, reply) => {
        readiness = () => {
            login(token({ sub: "b@example.invalid" }))
            return reply
        }
        const error = await failure()
        expect(sent()).toEqual(PREFLIGHT)
        expect(aiBlock(error)).toBe("paidUnavailable")
        expect(isAiNotReady(error)).toBe(false)
    })

    it("stays a cancellation when the user cancels during the check", async () => {
        const controller = new AbortController()
        readiness = (config) => {
            expect(config.signal).toBe(controller.signal)
            controller.abort()
            throw new AxiosError("canceled", "ERR_CANCELED", config)
        }
        const error = await failure(controller.signal)
        expect(sent()).toEqual(PREFLIGHT)
        expect((error as AxiosError).code).toBe("ERR_CANCELED")
        expect(aiBlock(error)).toBeUndefined()
        expect(toastError).not.toHaveBeenCalled()
    })
})

describe("a refusal after the payload was sent", () => {
    it("explains a 503 AI_NOT_READY and does not send again", async () => {
        generated = () => ({ status: 503, data: { code: "AI_NOT_READY", message: "PRIVATE" } })
        const error = await failure()
        expect(sent()).toEqual([...PREFLIGHT, `post ${ROUTINE}`])
        expect(isAiNotReady(error)).toBe(true)
        expect(toastError.mock.calls).toEqual([[AI_NOT_READY_COPY, { id: "ai-not-ready" }]])
        expect(generateErrorCopy(classifyGenerateError(error))).toMatchObject({ retryable: false })
        expect(aiErrorMessage(error, "parse")).toContain("직접 기록")
    })

    it.each<[string, Reply]>([
        ["a bare 503", { status: 503 }],
        ["ai_remote_error", { status: 503, data: { code: "ai_remote_error" } }],
        ["an unknown code", { status: 503, data: { code: "SOMETHING_NEW" } }],
        ["AI_NOT_READY without 503", { status: 500, data: { code: "AI_NOT_READY" } }],
        ["AI_PAID_UNAVAILABLE", { status: 503, data: { code: "AI_PAID_UNAVAILABLE" } }],
    ])("never claims that nothing was charged for %s", async (_, reply) => {
        generated = () => reply
        const error = await failure()
        expect(isAiNotReady(error)).toBe(false)
        expect(toastError).not.toHaveBeenCalled()
        const { title, description } = generateErrorCopy(classifyGenerateError(error))
        for (const text of [title, description, aiErrorMessage(error, "parse"), aiErrorMessage(error, "chat"), aiErrorMessage(error, "stt")]) {
            expect(text).not.toMatch(NO_CHARGE)
        }
    })

    it("leaves a fallback routine marked ai_remote_error as it was", async () => {
        generated = () => ({ status: 200, data: { fallbackReason: "ai_remote_error" } })
        await expect(generate()).resolves.toEqual({ fallbackReason: "ai_remote_error" })
        expect(fallbackReasonLabel("ai_remote_error")).not.toMatch(NO_CHARGE)
        expect(toastError).not.toHaveBeenCalled()
    })
})

describe("readiness copy", () => {
    it("keeps the records, states that nothing was counted, and says what to do", () => {
        expect(AI_NOT_READY_COPY).toMatch(/기존 기록은 그대로/)
        expect(AI_NOT_READY_COPY).toMatch(NO_CHARGE)
        expect(AI_NOT_READY_COPY).toMatch(/다시 시도/)
    })

    it.each<unknown>([
        undefined, null, "ok", 1, { data: ready }, { ...ready, paidReady: 1 }, { paidReady: true },
        { paidReady: true, readyFeatures: "ROUTINE" }, { paidReady: true, readyFeatures: ["ROUTINE", 1] },
    ])("does not read %j as an answer", (data) => {
        expect(readReadiness(data, "ROUTINE")).toBe("unknown")
    })

    it("needs the exact feature and ignores names it does not know", () => {
        expect(readReadiness({ paidReady: true, readyFeatures: ["NEW", "ROUTINE"] }, "ROUTINE")).toBe("ready")
        expect(readReadiness({ paidReady: true, readyFeatures: ["routine"] }, "ROUTINE")).toBe("notReady")
    })
})
