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
    const answer = (role: string, onRequest: (url: string) => void = () => {}, owner: unknown = undefined) =>
        get.mockImplementation(async (url: string) => {
            onRequest(url)
            if (url === ME) return { role, applicationStatus: "NONE", owner }
            return url === ADMIN_URL ? adminAnswer() : memberAnswer()
        })
    const signal = () => new AbortController().signal

    beforeEach(() => {
        vi.resetAllMocks()
        vi.stubGlobal("window", { localStorage: { getItem: () => stored, setItem, removeItem: vi.fn() } })
        login(ACCOUNT_A)
    })
    afterEach(() => vi.unstubAllGlobals())

    it.each([
        // A server from before the shared credit still sends a member all five.
        ["MEMBER", 0],
        ["TRAINER", 5],
        ["ADMIN", 5],
    ])("asks for the role, then for a %s's own allowance, keeps %i counts of it and stores nothing", async (role, counts) => {
        answer(role)
        const budget = await loadMemberBudget(ACCOUNT_A, signal())
        expect([budget?.limits.length, budget?.showsCounts ?? false]).toEqual([counts, counts > 0])
        expect(budget?.availability).toMatchObject({ DIET: "available", WORKOUT: "closed" })
        expect(requested()).toEqual([ME, MEMBER_URL])
        expect(setItem).not.toHaveBeenCalled()
    })

    it("gives the whole budget to the owner", async () => {
        answer("ADMIN", undefined, true)
        expect((await loadAdminBudget(ACCOUNT_A, signal()))?.state).toBe("OK")
        expect(requested()).toEqual([ME, ADMIN_URL])
        expect(setItem).not.toHaveBeenCalled()
    })

    it.each([false, undefined, null, "true", 1])("asks for no amount for an admin with owner %j", async (owner) => {
        answer("ADMIN", undefined, owner)
        expect(await loadAdminBudget(ACCOUNT_A, signal())).toBeNull()
        expect(requested()).toEqual([ME])
    })

    it.each(["MEMBER", "TRAINER"])("does not request the whole budget for a %s, whatever the token claims", async (role) => {
        answer(role)
        expect(await loadAdminBudget(ACCOUNT_A, signal())).toBeNull()
        expect(requested()).toEqual([ME])
    })

    it.each([
        ["the allowance", loadMemberBudget],
        ["the whole budget", loadAdminBudget],
    ])("does not request %s for a role it does not know", async (_, load) => {
        answer("MANAGER")
        await expect(load(ACCOUNT_A, signal())).rejects.toThrow("role")
        expect(requested()).toEqual([ME])
    })

    it.each([{ approved: "true" }, { enabled: undefined }, { blockReason: undefined }, { limits: null }])("fails on a malformed allowance %j", async (patch) => {
        get.mockImplementation(async (url: string) => (url === ME ? { role: "TRAINER", applicationStatus: "APPROVED" } : { ...memberAnswer(), ...patch }))
        await expect(loadMemberBudget(ACCOUNT_A, signal())).rejects.toThrow("ai-budget")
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

    it("never opens for a leftover demo session, with the flag on or off", () => {
        for (const enabled of [true, false]) expect(resolveView(enabled, "demo", ready)).toEqual({ status: "session", gate: "demo" })
    })
})
