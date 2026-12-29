import { AxiosError, type InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getKstToday } from "@/utils/date"
import { A, B, finish, HOUR, MINUTE, openBrowser, pass, sleep, tokenFor, uidOf, type Behaviour } from "./sessionHarness"

/* The app's real HTTP client and the sandbox's own, with the real login and renewal. Only the network is fake. */

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

let browser: ReturnType<typeof openBrowser>
let tab: Awaited<ReturnType<typeof browser.openTab>>
let api: typeof import("@/lib/axios/AxiosController").default
let policy: typeof import("@/lib/axios/requestPolicy")

/** The API as it is: 401 for a token that has ended or was refused, whatever the browser believes. */
type Sent = { method: string; url: string; body: unknown; params: unknown; token: string }
let sent: Sent[]
let refused: Set<string>
let refuseAll: boolean
const bearer = (config: InternalAxiosRequestConfig) => String(config.headers.Authorization ?? "").replace("Bearer ", "")
const expired = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).exp * 1000 <= Date.now()
const answers: Record<string, () => unknown> = {
    "/api/trainer/ai-budget/me": () => ({
        approved: true, enabled: true, dayKst: getKstToday(), blockReason: null,
        limits: [{ feature: "ROUTINE", limit: 5, used: 2, remaining: 3 }, { feature: "WORKOUT", limit: 5, used: 2, remaining: 3 }],
    }),
    "/api/v1/ai/readiness": () => ({ paidReady: true, readyFeatures: ["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT"] }),
}
/** Runs before the API answers, for what happens elsewhere in the meantime. */
let meanwhile: ((request: Sent) => void) | null

const refreshes = () => browser.server.times("refresh")
const lines = () => sent.map(({ method, url }) => `${method} ${url}`)
const failure = (request: Promise<unknown>) => finish(request.then(() => null, (cause: AxiosError) => cause))
/** A caller tells a lost connection from a refusal by these two. */
const answerOf = (cause: AxiosError | null) => [cause?.code, cause?.response]

beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.clearAllMocks()
    browser = openBrowser()
    tab = await browser.openTab()
    api = (await import("@/lib/axios/AxiosController")).default
    policy = await import("@/lib/axios/requestPolicy")
    sent = []
    refused = new Set()
    refuseAll = false
    meanwhile = null
    api.defaults.adapter = async (config) => {
        const request = { method: config.method ?? "", url: config.url ?? "", body: config.data, params: config.params, token: bearer(config) }
        sent.push(request)
        await Promise.resolve()
        meanwhile?.(request)
        const status = refuseAll || !request.token || expired(request.token) || refused.has(request.token) ? 401 : 200
        const response = { data: answers[request.url]?.() ?? "ok", status, statusText: "", headers: {}, config }
        if (status === 401) throw new AxiosError("refused", "ERR_BAD_REQUEST", config, null, response)
        return response
    }
    await finish(tab.signIn(A))
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})
/** The server no longer accepts the token, although this browser thinks that it is good. */
const refuseToken = () => {
    const token = tab.login().token!
    refused.add(token)
    return token
}

describe("before a request", () => {
    it("renews a token that has ended, once for everything that waits for it", async () => {
        const { token } = tab.login()
        sleep(8 * HOUR)
        await finish(Promise.all([api.get("/api/a"), api.get("/api/b"), api.post("/api/diet-logs", [{ meal: 1 }]), api.put("/api/c", {})]))
        expect(refreshes()).toBe(1)
        expect(sent).toHaveLength(4)
        expect(new Set(sent.map((request) => request.token))).toEqual(new Set([tab.login().token]))
        expect(tab.login().token).not.toBe(token)
    })

    it("sends nothing while the login cannot be confirmed, and signs nobody out", async () => {
        const { token } = tab.login()
        sleep(8 * HOUR)
        browser.server.always.refresh = "offline"
        const cause = await failure(api.post("/api/workouts", { sets: 1 }))
        expect(answerOf(cause)).toEqual(["ERR_NETWORK", undefined])
        expect(policy.isAuthExpiredError(cause)).toBe(false)
        expect([sent, tab.login().token, toast.error.mock.calls]).toEqual([[], token, []])
    })

    it("sends nothing for the next person who signs in", async () => {
        sleep(8 * HOUR)
        browser.server.next.refresh = [{ after: 3_000 }]
        const request = failure(api.post("/api/workouts", { sets: "of A" }))
        await pass(1_000)
        tab.login().setToken(tokenFor(B))
        expect(await request).toMatchObject({ code: "ERR_NETWORK" })
        expect([sent, uidOf(tab.login().token)]).toEqual([[], B])
    })

    it("asks the session server nothing while signed out", async () => {
        tab.login().logout()
        await pass(0)
        browser.server.calls = []
        await failure(api.get("/api/a"))
        expect([browser.server.calls, sent.map((request) => request.token), toast.error.mock.calls]).toEqual([[], [""], []])
    })
})

describe("after a 401", () => {
    it.each<[string, () => Promise<unknown>]>([
        ["GET", () => api.get("/api/logs", { params: { from: "2026-12-01", tag: ["a", "b"] } })],
        ["PUT", () => api.put("/api/profile/me", { nickname: "이름", goals: [1, 2] })],
        ["DELETE", () => api.delete("/api/logs/7")],
        ["POST with a requestId", () => api.post("/api/v1/trainer/pt/grants", { requestId: "0f8f", quantity: 3 })],
        ["PATCH with a requestId", () => api.patch("/api/x", { requestId: "0f90", value: 3 })],
    ])("sends a %s once more, unchanged but for the token", async (_name, request) => {
        const old = refuseToken()
        await expect(finish(request())).resolves.toBe("ok")
        const [first, second, ...more] = sent
        expect(more).toEqual([])
        expect({ ...second, token: "" }).toEqual({ ...first, token: "" })
        expect([first.token, second.token, refreshes()]).toEqual([old, tab.login().token, 1])
    })

    it.each<[string, () => Promise<unknown>]>([
        ["a workout", () => api.post("/api/workouts", { sets: 1 })],
        ["a meal", () => api.post("/api/diet-logs", [{ name: "밥" }])],
        ["a program change", () => api.patch("/api/programs/1", { name: "새 이름" })],
        ["a body with an empty requestId", () => api.post("/api/x", { requestId: "" })],
        ["a form", () => api.post("/api/x", new FormData())],
    ])("never sends %s twice by itself, but keeps the login for the next try", async (_name, request) => {
        refuseToken()
        const cause = await failure(request())
        // Like a lost connection: the screens then look for the record before they offer to save again.
        expect(answerOf(cause)).toEqual(["ERR_NETWORK", undefined])
        expect(policy.isAuthExpiredError(cause)).toBe(false)
        expect([sent.length, refreshes(), uidOf(tab.login().token), toast.error.mock.calls]).toEqual([1, 1, A, []])
        await expect(finish(request())).resolves.toBe("ok")
    })

    it("never sends a paid request twice, even with a requestId", async () => {
        meanwhile = ({ url }) => {
            if (url === "/api/routines/generate") refuseToken()
        }
        const cause = await failure(api.post("/api/routines/generate", { requestId: "0f91" }))
        expect(answerOf(cause)).toEqual(["ERR_NETWORK", undefined])
        expect(lines().filter((line) => line.startsWith("post"))).toEqual(["post /api/routines/generate"])
    })

    it("sends no paid request at all while the login cannot be confirmed", async () => {
        sleep(HOUR)
        browser.server.always.refresh = { status: 502 }
        expect(await failure(api.post("/api/routines/generate", {}))).toMatchObject({ reason: "paidUnavailable" })
        expect(sent).toEqual([])
    })

    it("goes through with a paid request when the token was renewed between its checks", async () => {
        let renewed: Promise<unknown> | null = null
        meanwhile = ({ url }) => {
            if (url === "/api/trainer/ai-budget/me") renewed = tab.renewSession(tab.login().token!)
        }
        const old = tab.login().token
        await expect(finish(api.post("/api/routines/generate", {}))).resolves.toBe("ok")
        await finish(renewed!)
        expect(lines().at(-1)).toBe("post /api/routines/generate")
        expect(tab.login().token).not.toBe(old)
    })

    it("signs out when the renewed token is refused too, without a third try, and ends the session", async () => {
        refuseAll = true
        const cause = await failure(api.get("/api/logs"))
        expect(policy.isAuthExpiredError(cause)).toBe(true)
        expect([sent.length, refreshes(), tab.login().token]).toEqual([2, 1, null])
        expect(toast.error).toHaveBeenCalledTimes(1)
        await pass(1_200)
        expect(browser.server.owner()).toBeNull()
        expect(browser.location.assign.mock.calls).toEqual([["/login?next=%2Fmy"]])
    })

    it("signs out once when the server has ended the session, however many requests were on their way", async () => {
        refuseToken()
        browser.server.revoke(A)
        const causes = await finish(Promise.all(["/api/a", "/api/b", "/api/c"].map((url) => api.get(url).catch((cause: unknown) => cause))))
        expect(causes.map(policy.isAuthExpiredError)).toEqual([true, true, true])
        expect([sent.length, refreshes(), tab.login().token, toast.error.mock.calls.length]).toEqual([3, 1, null, 1])
        await pass(2_000)
        expect([browser.location.assign.mock.calls.length, browser.server.times("logout")]).toEqual([1, 0])
    })

    it.each<[string, Behaviour]>([
        ["no connection", "offline"],
        ["a failed gateway", { status: 502 }],
        ["a busy session", { status: 409, code: "SESSION_BUSY" }],
    ])("signs nobody out on %s", async (_name, behaviour) => {
        const token = refuseToken()
        browser.server.always.refresh = behaviour
        const cause = await failure(api.get("/api/logs"))
        expect(answerOf(cause)).toEqual(["ERR_NETWORK", undefined])
        expect(tab.login()).toMatchObject({ token, renewable: true })
        expect([sent.length, toast.error.mock.calls, browser.server.times("logout")]).toEqual([1, [], 0])
    })

    it("uses a token that another tab has renewed already", async () => {
        const other = await browser.openTab()
        refuseToken()
        meanwhile = ({ url }) => {
            if (url === "/api/logs" && sent.length === 1) other.login().continueLogin(tokenFor(A), true)
        }
        await expect(finish(api.get("/api/logs"))).resolves.toBe("ok")
        expect([sent.length, refreshes()]).toEqual([2, 0])
    })

    it("neither repeats a request for, nor signs out, the person who signed in meanwhile", async () => {
        refuseToken()
        const other = tokenFor(B)
        meanwhile = () => {
            if (sent.length === 1) tab.login().setToken(other)
        }
        await failure(api.get("/api/logs"))
        expect([sent.length, tab.login().token, toast.error.mock.calls]).toEqual([1, other, []])
    })

    it("does not repeat a request for the person who signed in during the renewal", async () => {
        refuseToken()
        browser.server.next.refresh = [{ after: 3_000 }]
        const request = failure(api.delete("/api/logs/7"))
        await pass(1_000)
        tab.login().setToken(tokenFor(B))
        await request
        expect([sent.length, uidOf(tab.login().token)]).toEqual([1, B])
    })

    it("does not send the second try with the token of somebody who signed in right before it", async () => {
        const first = tab.login().token
        tab.login().setToken(tokenFor(B))
        const again = { method: "delete", url: "/api/logs/7", fitcoreRepeatOf: first }
        expect(answerOf(await failure(api.request(again)))).toEqual(["ERR_NETWORK", undefined])
        expect(sent).toEqual([])
    })

    it("keeps the workout player open with what it has when the session has ended", async () => {
        browser.location.pathname = "/ai_routine/player"
        const token = refuseToken()
        browser.server.revoke(A)
        const cause = await failure(api.post("/api/workouts", { sets: 1 }))
        expect(policy.isAuthExpiredError(cause)).toBe(true)
        expect([tab.login().token, toast.error.mock.calls]).toEqual([token, []])
    })

    it.each(["/api/v1/ai/readiness", "/api/v1/auth/mode"])("does not renew or sign out for %s, which an older server answers with 401", async (url) => {
        refuseToken()
        await failure(api.get(url))
        expect([refreshes(), uidOf(tab.login().token), toast.error.mock.calls]).toEqual([0, A, []])
    })

    it("treats a login from before as always: signed out at the first 401", async () => {
        tab.login().setToken(tokenFor(A))
        await pass(0)
        browser.server.calls = []
        refuseToken()
        const cause = await failure(api.get("/api/logs"))
        expect(policy.isAuthExpiredError(cause)).toBe(true)
        expect([sent.length, browser.server.calls, tab.login().token]).toEqual([1, [], null])
    })
})

describe("the sandbox of the owner", () => {
    type Request = import("@/app/admin/sandbox/_lib/sandboxTransport").SandboxRequest
    const open = async (send: (request: Request) => Promise<unknown>) => {
        const { openPersonaSession } = await import("@/app/admin/sandbox/_lib/sandboxSession")
        const { SandboxRequestError } = await import("@/app/admin/sandbox/_lib/sandboxTransport")
        const closed = vi.fn()
        const owner = {
            accountId: A,
            token: async () => (await tab.tokenForRequest().catch(() => null)) ?? Promise.reject(new SandboxRequestError("ERR_NETWORK")),
        }
        return { closed, persona: openPersonaSession({ owner, persona: "TRAINER", onClosed: closed, send }) }
    }

    it("stays in a role for longer than a token lasts, each request with the token of now and the role's header", async () => {
        const requests: Request[] = []
        const { persona, closed } = await open(async (request) => (requests.push(request), []))
        await finish(persona.listMembers())
        sleep(3 * HOUR)
        await finish(persona.listMembers())
        expect(requests.map((request) => [expired(request.token), request.persona])).toEqual([[true, "TRAINER"], [false, "TRAINER"]])
        expect([refreshes(), closed.mock.calls]).toEqual([1, []])
        // Nothing of the sandbox reaches the session server.
        for (const { init } of browser.server.calls) expect(JSON.stringify(init.headers)).not.toMatch(/sandbox/i)
    })

    it("sends nothing and closes nothing while the login cannot be confirmed", async () => {
        const send = vi.fn(async () => [])
        const { persona, closed } = await open(send)
        sleep(3 * HOUR)
        browser.server.always.refresh = "offline"
        await expect(finish(persona.listMembers())).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect([send.mock.calls, closed.mock.calls]).toEqual([[], []])
    })

    it("closes the role and sends nothing when somebody else signed in during the renewal", async () => {
        const send = vi.fn(async () => [])
        const { persona, closed } = await open(send)
        sleep(3 * HOUR)
        browser.server.next.refresh = [{ after: 3_000 }]
        const list = persona.listMembers()
        list.catch(() => {})
        await pass(1_000)
        tab.login().setToken(tokenFor(B))
        await expect(finish(list)).rejects.toMatchObject({ name: "SandboxClosedError" })
        expect([send.mock.calls, closed.mock.calls]).toEqual([[], [["account"]]])
    })

    it("sends nothing after the role was left during the renewal", async () => {
        const send = vi.fn(async () => [])
        const { persona } = await open(send)
        sleep(3 * HOUR)
        browser.server.next.refresh = [{ after: 3_000 }]
        const list = persona.listMembers()
        list.catch(() => {})
        await pass(1_000)
        persona.close()
        await expect(finish(list)).rejects.toMatchObject({ name: "SandboxClosedError" })
        await pass(MINUTE)
        expect(send).not.toHaveBeenCalled()
    })
})
