import type { InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { AI_READINESS_PATH } from "@/lib/axios/aiReadiness"
import { aiBlock } from "@/lib/axios/paidAccess"
import { getKstToday } from "@/utils/date"
import { DEMO_MODE_STORAGE_KEY } from "@/utils/demoMode"

/* The real request interceptor. Only the adapter is fake, so nothing reaches a network. */

const auth = vi.hoisted(() => ({ token: null as string | null, logout: vi.fn() }))
vi.mock("@/store/authStore", () => ({ useAuthStore: { getState: () => auth } }))

const BUDGET = "/api/trainer/ai-budget/me"
const ROUTINE = "/api/routines/generate"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: object) => `${encode({ alg: "none" })}.${encode({ sub: "a@example.invalid", auth: "ROLE_USER", ...claims })}.sig`

const storage = new Map<string, string>()
const login = (value: string | null) => {
    auth.token = value
    storage.set("auth-storage", JSON.stringify({ state: { token: value } }))
}
const allowance = (patch: object = {}) => ({
    approved: true,
    enabled: true,
    dayKst: getKstToday(),
    limits: [{ feature: "ROUTINE", limit: 5, used: 2, remaining: 3 }],
    blockReason: null,
    ...patch,
})

const spent = (remaining: number) => ({ limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining }] })
const master = (patch: object = {}) => allowance({ unlimited: true, quotaScope: "MASTER", ...spent(5), ...patch })

const sent: string[] = []
let answer: () => unknown
let ready: string[]

const generate = () => AxiosController.post(ROUTINE, { note: "PRIVATE" })
const refusal = () => generate().then(() => "sent", aiBlock)

beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    const localStorage = { getItem: (key: string) => storage.get(key) ?? null }
    vi.stubGlobal("localStorage", localStorage)
    vi.stubGlobal("window", { localStorage, location: { pathname: "/ai_routine/generator", search: "" } })
    storage.clear()
    sent.length = 0
    answer = allowance
    ready = ["ROUTINE"]
    login(token({}))
    AxiosController.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        sent.push(`${config.method} ${config.url}`)
        const data = config.url === BUDGET ? answer()
            : config.url === AI_READINESS_PATH ? { paidReady: ready.length > 0, readyFeatures: ready } : "ok"
        return { data, status: 200, statusText: "", headers: {}, config }
    }
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

describe("AI request gate", () => {
    const allowed = [`get ${BUDGET}`, `get ${AI_READINESS_PATH}`, `post ${ROUTINE}`]

    it.each(["ROLE_USER", "ROLE_TRAINER", "ROLE_ADMIN"])("asks for the allowance before every request of a %s account", async (role) => {
        login(token({ auth: role }))
        await expect(generate()).resolves.toBe("ok")
        await generate()
        expect(sent).toEqual([...allowed, ...allowed])
    })

    it("does not need a trainer's approval", async () => {
        answer = () => allowance({ approved: false })
        expect(await refusal()).toBe("sent")
        expect(sent).toEqual(allowed)
    })

    it.each([0, 5])("sends for the unlimited owner after 5 of 5, with remaining %i, and still asks for readiness", async (remaining) => {
        answer = () => master(spent(remaining))
        expect(await refusal()).toBe("sent")
        expect(sent).toEqual(allowed)

        sent.length = 0
        ready = []
        expect(await refusal()).toBe("paidUnavailable")
        expect(sent).toEqual(allowed.slice(0, 2))
    })

    it.each<[string, unknown, string]>([
        ["the global limit", master({ blockReason: "AI_RATE_LIMIT" }), "dailyLimit"],
        ["a stopped budget", master({ blockReason: "BUDGET_STOP" }), "paidUnavailable"],
        ["AI switched off", master({ enabled: false }), "paidUnavailable"],
        ["an unlimited answer for another scope", allowance({ unlimited: true, quotaScope: "ACCOUNT", ...spent(0) }), "dailyLimit"],
    ])("keeps the owner's payload on the device for %s", async (_, data, reason) => {
        answer = () => data
        login(token({ auth: "ROLE_ADMIN" }))
        expect(await refusal()).toBe(reason)
        expect(sent).toEqual([`get ${BUDGET}`])
    })

    it.each<[string, unknown, string]>([
        ["switched off", allowance({ enabled: false }), "paidUnavailable"],
        ["a stopped budget", allowance({ blockReason: "BUDGET_STOP" }), "paidUnavailable"],
        ["an unknown reason", allowance({ blockReason: "SOMETHING_NEW" }), "paidUnavailable"],
        ["the daily limit", allowance({ blockReason: "AI_RATE_LIMIT" }), "dailyLimit"],
        ["no requests left", allowance({ limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining: 0 }] }), "dailyLimit"],
        ["another feature only", allowance({ limits: [{ feature: "DIET", limit: 10, used: 0, remaining: 10 }] }), "paidUnavailable"],
        ["yesterday's counts", allowance({ dayKst: "2000-01-01" }), "paidUnavailable"],
        ["a malformed answer", allowance({ enabled: "true" }), "paidUnavailable"],
        ["an empty answer", null, "paidUnavailable"],
    ])("keeps the payload on the device for %s, whatever the role", async (_, data, reason) => {
        answer = () => data
        for (const role of ["ROLE_USER", "ROLE_TRAINER", "ROLE_ADMIN"]) {
            login(token({ auth: role }))
            expect(await refusal()).toBe(reason)
        }
        expect(new Set(sent)).toEqual(new Set([`get ${BUDGET}`]))
    })

    it.each([403, 500])("keeps the payload on the device when the check fails with %i", async (status) => {
        answer = () => {
            throw Object.assign(new Error("refused"), { response: { status } })
        }
        expect(await refusal()).toBe("paidUnavailable")
        expect(sent).toEqual([`get ${BUDGET}`])
    })

    it.each<[string, () => void]>([
        ["a demo token", () => login(token({ demo: true }))],
        ["a leftover demo flag", () => void storage.set(DEMO_MODE_STORAGE_KEY, "true")],
        ["no login", () => login(null)],
        ["an unreadable token", () => login("broken")],
        ["a login that changed in another tab", () => void (auth.token = token({ sub: "b@example.invalid" }))],
        ["the feature flag off", () => vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")],
    ])("asks and sends nothing for %s", async (_, arrange) => {
        arrange()
        expect(await refusal()).toBe("paidUnavailable")
        expect(sent).toEqual([])
    })

    it("sends nothing when the account changes during the check", async () => {
        answer = () => {
            login(token({ sub: "b@example.invalid" }))
            return allowance()
        }
        expect(await refusal()).toBe("paidUnavailable")
        expect(sent).toEqual([`get ${BUDGET}`])
    })
})
