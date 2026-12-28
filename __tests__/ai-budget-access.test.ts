import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { loadAdminBudget, loadMemberBudget } from "@/app/ai-budget/budgetApi"
import { REFRESH_MS, resolveView, watchBudget, type Outcome } from "@/app/ai-budget/useBudget"
import { SessionChangedError } from "@/app/trainer/session"
import AxiosController from "@/lib/axios/AxiosController"
import { adminAnswer, memberAnswer, NOW } from "./ai-budget-fixtures"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn() } }))
vi.mock("@/store/authStore", () => ({ useAuthStore: vi.fn() }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))

const ME = "/api/trainer/me"
const MEMBER_URL = "/api/trainer/ai-budget/me"
const ADMIN_URL = "/api/admin/ai-budget"
const ACCOUNT_A = "a@example.invalid"
const ACCOUNT_B = "b@example.invalid"

const get = AxiosController.get as unknown as ReturnType<typeof vi.fn>
const requested = () => get.mock.calls.map(([url]) => url)

describe("budget requests", () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const setItem = vi.fn()
    let stored: string | null

    /** What another tab leaves in localStorage. The role claim must never matter. */
    const login = (sub: string) => {
        stored = JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub, auth: "ROLE_ADMIN" })}.sig` } })
    }
    const answer = (role: string, onRequest: (url: string) => void = () => {}) =>
        get.mockImplementation(async (url: string) => {
            onRequest(url)
            if (url === ME) return { role, applicationStatus: "NONE" }
            return url === ADMIN_URL ? adminAnswer() : memberAnswer()
        })
    const signal = () => new AbortController().signal

    beforeEach(() => {
        vi.resetAllMocks()
        vi.stubGlobal("window", { localStorage: { getItem: () => stored, setItem, removeItem: vi.fn() } })
        login(ACCOUNT_A)
    })
    afterEach(() => vi.unstubAllGlobals())

    it("asks for the role, then for that role's budget, and stores nothing", async () => {
        answer("MEMBER")
        expect((await loadMemberBudget(ACCOUNT_A, signal()))?.approved).toBe(true)
        expect(requested()).toEqual([ME, MEMBER_URL])

        get.mockClear()
        answer("ADMIN")
        expect((await loadAdminBudget(ACCOUNT_A, signal()))?.state).toBe("OK")
        expect(requested()).toEqual([ME, ADMIN_URL])
        expect(setItem).not.toHaveBeenCalled()
    })

    it.each([
        ["TRAINER", loadMemberBudget],
        ["ADMIN", loadMemberBudget],
        ["MEMBER", loadAdminBudget],
        ["TRAINER", loadAdminBudget],
    ] as const)("does not request a budget that is not %s's, whatever the token claims", async (role, load) => {
        answer(role)
        expect(await load(ACCOUNT_A, signal())).toBeNull()
        expect(requested()).toEqual([ME])
    })

    it("fails on a role it does not know", async () => {
        answer("MANAGER")
        await expect(loadAdminBudget(ACCOUNT_A, signal())).rejects.toThrow("role")
        expect(requested()).toEqual([ME])
    })

    it("sends nothing for an account that is no longer signed in", async () => {
        login(ACCOUNT_B)
        await expect(loadMemberBudget(ACCOUNT_A, signal())).rejects.toBeInstanceOf(SessionChangedError)
        expect(get).not.toHaveBeenCalled()
    })

    it.each([
        ["the role check", ME, [ME]],
        ["the budget request", MEMBER_URL, [ME, MEMBER_URL]],
    ])("throws the answer away when the account changes during %s", async (_, during, urls) => {
        answer("MEMBER", (url) => {
            if (url === during) login(ACCOUNT_B)
        })
        await expect(loadMemberBudget(ACCOUNT_A, signal())).rejects.toBeInstanceOf(SessionChangedError)
        expect(requested()).toEqual(urls)
    })
})

describe("watchBudget", () => {
    let becomeVisible: () => void
    let page: { visibilityState: string; addEventListener: (type: string, fn: () => void) => void; removeEventListener: () => void }
    const settled = vi.fn<(outcome: Outcome<string>) => void>()

    beforeEach(() => {
        vi.useFakeTimers({ now: NOW })
        settled.mockReset()
        becomeVisible = () => {}
        page = {
            visibilityState: "visible",
            addEventListener: (_, fn) => {
                becomeVisible = fn
            },
            removeEventListener: () => {
                becomeVisible = () => {}
            },
        }
        vi.stubGlobal("document", page)
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it("refreshes a visible tab and leaves a hidden one alone", async () => {
        const load = vi.fn(async () => "budget")
        const stop = watchBudget(load, settled)
        await vi.advanceTimersByTimeAsync(0)
        expect(load).toHaveBeenCalledTimes(1)
        expect(settled).toHaveBeenLastCalledWith({ error: null, budget: "budget", checkedAt: NOW })

        await vi.advanceTimersByTimeAsync(REFRESH_MS)
        expect(load).toHaveBeenCalledTimes(2)

        page.visibilityState = "hidden"
        await vi.advanceTimersByTimeAsync(REFRESH_MS * 3)
        expect(load).toHaveBeenCalledTimes(2)

        page.visibilityState = "visible"
        becomeVisible()
        expect(load).toHaveBeenCalledTimes(3)

        stop()
        becomeVisible()
        await vi.advanceTimersByTimeAsync(REFRESH_MS * 3)
        expect(load).toHaveBeenCalledTimes(3)
    })

    it("ignores a slow answer from before the latest request", async () => {
        const pending: ((value: string) => void)[] = []
        const signals: AbortSignal[] = []
        const load = (signal: AbortSignal) => {
            signals.push(signal)
            return new Promise<string>((resolve) => pending.push(resolve))
        }
        const stop = watchBudget(load, settled)
        await vi.advanceTimersByTimeAsync(0)
        becomeVisible()
        pending[1]("new")
        pending[0]("old")
        await vi.advanceTimersByTimeAsync(0)
        expect(signals[0].aborted).toBe(true)
        expect(settled.mock.calls.map(([outcome]) => outcome)).toEqual([{ error: null, budget: "new", checkedAt: NOW }])
        stop()
        expect(signals[1].aborted).toBe(true)
    })

    it("reports a failed refresh, so earlier numbers do not stay usable", async () => {
        const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce("budget").mockRejectedValueOnce({ response: { status: 403 } })
        const stop = watchBudget(load, settled)
        await vi.advanceTimersByTimeAsync(0)
        await vi.advanceTimersByTimeAsync(REFRESH_MS)
        expect(settled).toHaveBeenLastCalledWith({ error: "forbidden" })
        stop()
    })
})

describe("resolveView", () => {
    const ready: Outcome<string> = { error: null, budget: "budget", checkedAt: NOW }

    it("is ready only with the flag, the same account and an answer", () => {
        expect(resolveView(true, "ready", ready)).toEqual({ status: "ready", budget: "budget", checkedAt: NOW })
        expect(resolveView(false, "ready", ready)).toEqual({ status: "off" })
        expect(resolveView(true, "loading", ready)).toEqual({ status: "loading" })
        expect(resolveView(true, "ready", null)).toEqual({ status: "loading" })
        expect(resolveView(true, "ready", { error: "malformed" })).toEqual({ status: "failed", error: "malformed" })
        expect(resolveView(true, "ready", { ...ready, budget: null })).toEqual({ status: "wrongRole" })
        for (const gate of ["login", "demo", "signedOut", "switched"] as const) {
            expect(resolveView(true, gate, ready)).toEqual({ status: "session", gate })
        }
    })

    it("recognises demo mode even with the flag off, so built-in demo answers show no lock", () => {
        expect(resolveView(false, "demo", null)).toEqual({ status: "session", gate: "demo" })
    })
})
