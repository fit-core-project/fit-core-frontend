import { beforeEach, describe, expect, it, vi } from "vitest"
import { CREDITS_PATH, CREDIT_MAX, REASON_MAX, canRepeat, createCreditAdminApi, type CreditRequest } from "@/app/admin/accounts/_lib/creditAdminApi"
import { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"

/* Contract 03, sections C1 and C2. All data is synthetic. */
const auth = vi.hoisted(() => {
    process.env.NEXT_PUBLIC_TRAINER_ENABLED = "true"
    return { stored: null as string | null, persona: false, demo: false }
})
const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: client }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => auth.demo }))
vi.mock("@/lib/persona/page", () => ({ isPersonaPage: () => auth.persona, activePersona: () => null }))
vi.mock("@/app/trainer/session", async (original) => {
    const session = await original<typeof import("@/app/trainer/session")>()
    const check = (accountId: string) => {
        if (auth.stored !== accountId) throw new session.SessionChangedError()
    }
    return {
        ...session,
        runForAccount: async (accountId: string, request: () => Promise<unknown>) => {
            check(accountId)
            try {
                return await request()
            } finally {
                check(accountId)
            }
        },
    }
})

const TRAINER = "3f0c1f6e-8f7e-4a52-9d6f-1f2f9a0b1c2d"
const REQUEST_ID = "0b8f6a52-6c0e-4a3e-9a51-0f1f7b0f9d11"
const URL = `${CREDITS_PATH}/${TRAINER}`
const grant: CreditRequest = { kind: "GRANT", requestId: REQUEST_ID, amount: 15000, reason: "1월 운영분" }

const account = (patch: object = {}) => ({ trainerId: TRAINER, nickname: "김코치", active: true, available: 14979, held: 20, spent: 1, ...patch })
const adjustment = (patch: object = {}) => ({
    adjustmentId: "12", requestId: REQUEST_ID, kind: "GRANT", amount: 15000,
    availableAfter: 15000, reason: "1월 운영분", actorId: "9a1e", createdAt: "2026-12-29T03:00:00Z", ...patch,
})
const applied = (patch: object = {}) => ({ changed: true, adjustment: adjustment(), account: account(), ...patch })

const refused = (status: number, code?: string) => Object.assign(new Error("http"), { response: { status, data: code ? { code } : "" } })
const lost = () => Object.assign(new Error("timeout"), { code: "ECONNABORTED" })

function setup(reply: unknown, { enabled = true, demo = false } = {}) {
    const respond = async () => {
        if (reply instanceof Error) throw reply
        return reply
    }
    const http = { get: vi.fn(respond), post: vi.fn(respond) }
    const calls = () => http.get.mock.calls.length + http.post.mock.calls.length
    return { http, calls, api: createCreditAdminApi({ http, enabled, isDemo: () => demo }) }
}
const failureOf = (promise: Promise<unknown>): Promise<TrainerAdminError> =>
    promise.then(
        () => {
            throw new Error("expected a failure")
        },
        (error: unknown) => {
            if (error instanceof TrainerAdminError) return error
            throw error
        },
    )
const kindOf = async (promise: Promise<unknown>) => (await failureOf(promise)).kind

describe("reading a balance", () => {
    it("asks for one trainer and keeps only the numbers", async () => {
        const { api, http } = setup(account({ email: "someone@example.invalid" }))
        const { signal } = new AbortController()
        expect(await api.getBalance(TRAINER, signal)).toEqual({ active: true, available: 14979, held: 20, spent: 1 })
        expect(http.get.mock.calls).toEqual([[URL, { signal }]])
    })

    it("starts at zero", async () => {
        const balance = await setup(account({ available: 0, held: 0, spent: 0 })).api.getBalance(TRAINER)
        expect(balance).toEqual({ active: true, available: 0, held: 0, spent: 0 })
    })

    it.each([refused(403), refused(404, "CREDIT_TRAINER_NOT_FOUND"), refused(404), refused(404, "FEATURE_DISABLED")])(
        "closes only the credits when the server has none for the account",
        async (error) => {
            expect(await setup(error).api.getBalance(TRAINER)).toBeNull()
        },
    )

    it.each([
        ["another trainer", account({ trainerId: "someone-else" })],
        ["no trainer", account({ trainerId: undefined })],
        ["an unknown state", account({ active: "true" })],
        ["a negative number", account({ available: -1 })],
        ["a fraction", account({ available: 1.5 })],
        ["text", account({ spent: "1" })],
        ["a missing number", account({ held: undefined })],
        ["a login page", "<!doctype html>"],
    ])("does not show %s", async (_name, body) => {
        expect(await kindOf(setup(body).api.getBalance(TRAINER))).toBe("malformed")
    })

    it("still fails when nobody is signed in", async () => {
        expect(await kindOf(setup(refused(401)).api.getBalance(TRAINER))).toBe("unauthenticated")
    })
})

describe("giving and taking back", () => {
    it.each([
        ["GRANT", "/grant"],
        ["REVOKE", "/revoke"],
    ] as const)("sends %s to its own path with exactly three fields", async (kind, path) => {
        const { api, http } = setup(applied({ adjustment: adjustment({ kind }) }))
        const result = await api.adjust(TRAINER, { ...grant, kind, reason: "  1월 운영분 " })
        expect(http.post.mock.calls).toEqual([[`${URL}${path}`, { requestId: REQUEST_ID, amount: 15000, reason: "1월 운영분" }]])
        expect(result).toEqual({ changed: true, balance: { active: true, available: 14979, held: 20, spent: 1 } })
    })

    it("tells a request that had been applied before", async () => {
        expect((await setup(applied({ changed: false })).api.adjust(TRAINER, grant)).changed).toBe(false)
    })

    it.each([0, -1, 1.5, CREDIT_MAX + 1, Number.NaN, Number.POSITIVE_INFINITY, "100", null])("never sends %j as an amount", async (amount) => {
        const { api, calls } = setup(applied())
        expect(await kindOf(api.adjust(TRAINER, { ...grant, amount: amount as number }))).toBe("invalid")
        expect(calls()).toBe(0)
    })

    it.each(["", "   ", "가".repeat(REASON_MAX + 1), "한 줄\n두 줄"])("never sends the reason %j", async (reason) => {
        const { api, calls } = setup(applied())
        expect(await kindOf(api.adjust(TRAINER, { ...grant, reason }))).toBe("invalid")
        expect(calls()).toBe(0)
    })

    it.each(["", "1", REQUEST_ID.toUpperCase(), `${REQUEST_ID}0`])("never sends %j as a request id", async (requestId) => {
        const { api, calls } = setup(applied())
        expect(await kindOf(api.adjust(TRAINER, { ...grant, requestId }))).toBe("invalid")
        expect(calls()).toBe(0)
    })

    it.each(["..", "../operations", "a/b", "a?b=1", ""])("rejects %j as an id in a path", async (id) => {
        const { api, calls } = setup(applied())
        expect(await kindOf(api.getBalance(id))).toBe("malformed")
        expect(await kindOf(api.adjust(id, grant))).toBe("malformed")
        expect(await kindOf(api.listHistory(id, 0))).toBe("malformed")
        expect(calls()).toBe(0)
    })

    it.each([
        ["another request", applied({ adjustment: adjustment({ requestId: "9a51f6a5-6c0e-4a3e-9a51-0f1f7b0f9d11" }) })],
        ["the other direction", applied({ adjustment: adjustment({ kind: "REVOKE" }) })],
        ["another amount", applied({ adjustment: adjustment({ amount: 1500 }) })],
        ["another trainer", applied({ account: account({ trainerId: "someone-else" }) })],
        ["no adjustment", applied({ adjustment: undefined })],
        ["no 'changed'", applied({ changed: undefined })],
        ["a login page", "<!doctype html>"],
        ["nothing", ""],
    ])("does not take an answer about %s as a success", async (_name, body) => {
        const error = await failureOf(setup(body).api.adjust(TRAINER, grant))
        expect(error.kind).toBe("malformed")
        expect(canRepeat(error)).toBe(true)
    })

    it.each([
        ["no answer", lost(), true],
        ["a server error", refused(502), true],
        ["busy", refused(409, "CREDIT_BUSY"), true],
        ["too many requests", refused(429), true],
        ["bad input", refused(400, "CREDIT_INPUT_INVALID"), false],
        ["not a trainer", refused(404, "CREDIT_TRAINER_NOT_FOUND"), false],
        ["an inactive trainer", refused(409, "CREDIT_TRAINER_INACTIVE"), false],
        ["too little left", refused(409, "CREDIT_INSUFFICIENT"), false],
        ["a used request id", refused(409, "CREDIT_REQUEST_CONFLICT"), false],
        ["not the owner", refused(403), false],
        ["signed out", refused(401), false],
    ])("sends once after %s, and says whether the same request may follow", async (_name, error, again) => {
        const { api, calls } = setup(error)
        expect(canRepeat(await failureOf(api.adjust(TRAINER, grant)))).toBe(again)
        expect(calls()).toBe(1)
    })
})

describe("history", () => {
    const page = (content: unknown[]) => ({ content, number: 0, totalPages: 1, totalElements: content.length })

    it("asks for one page and keeps the listed fields", async () => {
        const { api, http } = setup(page([adjustment({ email: "someone@example.invalid" }), adjustment({ adjustmentId: "11", kind: "MOVED", actorId: null })]))
        const { items } = await api.listHistory(TRAINER, 2)
        expect(http.get.mock.calls).toEqual([[`${URL}/history`, { signal: undefined, params: { page: 2, size: 20 } }]])
        expect(items[0]).toEqual({
            adjustmentId: "12", kind: "GRANT", amount: 15000, availableAfter: 15000,
            reason: "1월 운영분", actorId: "9a1e", createdAt: "2026-12-29T03:00:00.000Z",
        })
        expect(items[1]).toMatchObject({ kind: "UNKNOWN", actorId: null })
    })

    it("does not show an entry without its numbers", async () => {
        expect(await kindOf(setup(page([adjustment({ amount: null })])).api.listHistory(TRAINER, 0))).toBe("malformed")
    })
})

describe("who may send", () => {
    const OWNER = "owner@example.invalid"
    const load = () => import("@/app/admin/accounts/_lib/consoleClient")

    beforeEach(() => {
        auth.stored = OWNER
        auth.persona = false
        auth.demo = false
        client.get.mockReset()
        client.post.mockReset().mockResolvedValue(applied())
    })

    it("sends as the owner that opened the screen", async () => {
        const { adjustCreditsAs } = await load()
        expect((await adjustCreditsAs({ accountId: OWNER, owner: true }, TRAINER, grant)).changed).toBe(true)
        expect(client.post).toHaveBeenCalledTimes(1)
    })

    it.each([
        ["nobody is signed in", { accountId: null, owner: true }, "unauthenticated"],
        ["a delegated admin asks", { accountId: OWNER, owner: false }, "forbidden"],
        ["another tab signed in as someone else", { accountId: "before@example.invalid", owner: true }, "forbidden"],
    ])("sends nothing when %s", async (_name, actor, kind) => {
        const { adjustCreditsAs } = await load()
        expect(await kindOf(adjustCreditsAs(actor, TRAINER, grant))).toBe(kind)
        expect(client.post).not.toHaveBeenCalled()
    })

    it("does not show the answer to someone who signed in meanwhile", async () => {
        client.post.mockImplementation(async () => {
            auth.stored = "next@example.invalid"
            return applied()
        })
        const { adjustCreditsAs } = await load()
        expect(await kindOf(adjustCreditsAs({ accountId: OWNER, owner: true }, TRAINER, grant))).toBe("forbidden")
    })

    it.each(["persona", "demo"] as const)("asks nothing in the page of a test role or the demo (%s)", async (mode) => {
        auth[mode] = true
        const { adjustCreditsAs, creditAdminApi, operationsApi } = await load()
        for (const request of [
            () => creditAdminApi.getBalance(TRAINER),
            () => creditAdminApi.listHistory(TRAINER, 0),
            () => operationsApi.getOperations(),
            () => adjustCreditsAs({ accountId: OWNER, owner: true }, TRAINER, grant),
        ]) {
            expect(await kindOf(request())).toBe("demo")
        }
        expect(client.get).not.toHaveBeenCalled()
        expect(client.post).not.toHaveBeenCalled()
    })
})
