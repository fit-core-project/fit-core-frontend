import type { AxiosError } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AUTH_KEY, B, finish, MINUTE, pass, sleep } from "../auth/sessionHarness"
import { budget, deferred } from "../admin-sandbox-server"
import { masterAnswer } from "../ai-budget-fixtures"
import { ENTER, openPersonaBrowser, type LoadedPage, type PersonaBrowser, type Reply } from "./personaBrowser"

/* Every request of a role's page: with its own token or not at all, and never as the owner. */

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

let browser: PersonaBrowser
let page: LoadedPage
let owner: string
/** What localStorage held when the role was opened. */
let saved: string

beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    vi.clearAllMocks()
    browser = openPersonaBrowser()
    owner = browser.signInOwner()
    page = await browser.load("/admin/sandbox")
    await finish(page.enterPersona("MEMBER_1"))
    page = await browser.follow()
    saved = browser.shared()
})
afterEach(() => {
    // In every test: the owner's token went to /enter only, and no request carried the sandbox header or a cookie.
    for (const sent of browser.server.sent) {
        expect([sent.as === "OWNER", sent.token === owner, sent.header, sent.cookies]).toEqual([false, false, null, false])
    }
    expect(new Set(browser.server.controls.map(({ call }) => call))).toEqual(new Set([ENTER]))
    expect(browser.server.session.times("logout")).toBe(0)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

const failure = (request: Promise<unknown>) => finish(request.then(() => null, (cause: AxiosError<{ code?: string }>) => cause))
const mode = () => page.getPersonaPage()
const calls = () => browser.server.calls()

describe("a request of a role", () => {
    it("carries the role's token alone", async () => {
        expect(await finish(page.api.get("/api/workouts"))).toBe("MEMBER_1 data")
        expect(await finish(page.api.post("/api/diet-logs", [{ foodName: "물" }]))).toBe("MEMBER_1 data")
        expect(browser.server.sent.map(({ call, as, token }) => [call, as, token])).toEqual([
            ["GET /api/workouts", "MEMBER_1", page.login().token],
            ["POST /api/diet-logs", "MEMBER_1", page.login().token],
        ])
        expect(browser.shared()).toBe(saved)
    })

    it("drops what a caller sets itself: the header, another token, cookies", async () => {
        await finish(page.api.get("/api/workouts", { withCredentials: true, headers: { "x-fitcore-sandbox": "TRAINER", Authorization: `Bearer ${owner}` } }))
        expect(browser.server.sent[0]).toMatchObject({ as: "MEMBER_1", header: null, cookies: false })
    })

    it.each([
        ["GET", "/api/trainer/me"],
        ["GET", "/api/trainer/help/guides"],
        ["POST", "/api/trainer/pt/links/1/appointments"],
        ["GET", "/api/diet-logs/summary?date=2026-12-29"],
        ["PUT", "/api/nutrition-targets"],
        ["DELETE", "/api/programs/1"],
        ["PATCH", "/api/routines/1"],
        ["GET", "/api/weight/loads"],
        ["GET", "/api/profile/me"],
        ["PUT", "/api/profile/me"],
        ["GET", "/api/profile/check-nickname/%ED%95%9C%EA%B8%80"],
        ["GET", "/api/users/1"],
        ["GET", "/api/exercises?q=a"],
        ["GET", "/api/v1/ai/readiness"],
    ])("may be %s %s", (method, url) => {
        expect(page.isPersonaPage()).toBe(true)
        return import("@/lib/persona/transport").then(({ isPersonaRoute }) => expect(isPersonaRoute(method, url)).toBe(true))
    })

    it.each([
        ["GET", "/api/v1/admin/sandbox"],
        ["POST", "/api/v1/admin/sandbox/reset"],
        ["POST", "/api/v1/admin/sandbox/enter"],
        ["GET", "/api/admin/ai-budget"],
        ["GET", "/api/v1/auth/agreements"],
        ["POST", "/api/v1/auth/agreements"],
        ["POST", "/api/v1/auth/link-ticket"],
        ["DELETE", "/api/profile/me"],
        ["DELETE", "/api/users/me"],
        ["POST", "/api/exercises"],
        ["PUT", "/api/profile/check-nickname/a"],
        ["GET", "/api/health"],
        ["GET", "/api/trainers"],
        ["GET", "/api/workouts-export"],
        // The same places written in another way.
        ["GET", "/api/workouts/../v1/auth/agreements"],
        ["GET", "/api/workouts/%2e%2e/v1/admin/sandbox"],
        ["GET", "/api/workouts/..%2Fv1/admin/sandbox"],
        ["GET", "/api/workouts\\..\\v1\\admin"],
        ["GET", "//evil.example.invalid/api/workouts"],
        ["GET", "https://evil.example.invalid/api/workouts"],
        ["GET", "api/workouts"],
        ["GET", ""],
    ])("may not be %s %s, and never leaves the browser", async (method, url) => {
        const cause = await failure(page.api.request({ method, url }))
        expect([cause?.response?.status, cause?.response?.data?.code]).toEqual([403, "SANDBOX_ROUTE_BLOCKED"])
        expect([calls(), mode()?.mode, browser.went]).toEqual([[], "active", []])
    })

    it("asks for the allowance of the role before anything paid, and refuses the owner's", async () => {
        browser.server.on("GET /api/v1/ai/readiness", { data: { paidReady: true, readyFeatures: ["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT"] } })
        browser.server.on("GET /api/trainer/ai-budget/me", { data: budget() })
        expect(await finish(page.api.post("/api/ai/parse-diet", { text: "물" }))).toBe("MEMBER_1 data")
        expect(calls().at(-1)).toBe("POST /api/ai/parse-diet")
        expect(calls()).toContain("GET /api/trainer/ai-budget/me")

        browser.server.on("GET /api/trainer/ai-budget/me", { data: budget({ quotaScope: "SANDBOX_MEMBER", unlimited: true }) })
        for (const action of ["parse-diet", "parse-log", "generate-routine", "supplement-chat", "stt"]) {
            expect(await finish(page.api.post("/api/ai/" + action, { text: "합성" }))).toBe("MEMBER_1 data")
        }
        browser.server.sent = []
        for (const answer of [budget({ quotaScope: "SANDBOX_TRAINER", unlimited: true }), masterAnswer({ dayKst: "2026-12-29" }), budget({ quotaScope: "ACCOUNT" }), { limits: [] }]) {
            browser.server.on("GET /api/trainer/ai-budget/me", { data: answer })
            expect(await failure(page.api.post("/api/ai/parse-diet", { text: "물" }))).not.toBeNull()
        }
        expect(calls()).not.toContain("POST /api/ai/parse-diet")
    })

    it("reads a workout sentence as a member without a daily limit, but not on the trainer's allowance", async () => {
        browser.server.on("GET /api/v1/ai/readiness", { data: { paidReady: true, readyFeatures: ["WORKOUT"] } })
        const limits = [{ feature: "WORKOUT", limit: 15, used: 15, remaining: 0 }]
        const parse = () => page.api.post("/api/ai/parse-log", { text: "스쿼트 80kg 5회 5세트" })

        browser.server.on("GET /api/trainer/ai-budget/me", { data: budget({ quotaScope: "SANDBOX_TRAINER", unlimited: true, limits }) })
        expect(await failure(parse())).not.toBeNull()
        expect(calls()).not.toContain("POST /api/ai/parse-log")

        browser.server.on("GET /api/trainer/ai-budget/me", { data: budget({ quotaScope: "SANDBOX_MEMBER", unlimited: true, limits }) })
        expect(await finish(parse())).toBe("MEMBER_1 data")
        expect(calls().filter((call) => call === "POST /api/ai/parse-log")).toHaveLength(1)
    })
})

describe("an answer", () => {
    it.each<[string, string, string, Reply]>([
        ["unconfirmed", "without the role's name", "/api/workouts", { data: "SECRET", echo: null }],
        ["unconfirmed", "with the name of another role", "/api/workouts", { data: "SECRET", echo: "TRAINER" }],
        ["identity", "about another account", "/api/profile/me", { data: { userId: "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01", nickname: "SECRET" } }],
        ["identity", "about no account", "/api/profile/me", { data: { nickname: "SECRET" } }],
        ["identity", "that says it is the owner", "/api/trainer/me", { data: { role: "ADMIN", owner: true, applicationStatus: "NONE" } }],
        ["identity", "with another role", "/api/trainer/me", { data: { role: "TRAINER", owner: false, applicationStatus: "NONE" } }],
    ])("ends the role (%s) when it comes %s, and nobody sees it", async (reason, _name, path, reply) => {
        page.accountStorage().setItem("draft", "of the role")
        browser.server.on(`GET ${path}`, reply)
        const cause = await failure(page.api.get(path))
        expect([cause?.code, cause?.response, JSON.stringify(cause?.message)]).toEqual(["ERR_NETWORK", undefined, '"Network Error"'])
        expect([mode(), browser.went, browser.record(), browser.roleData()]).toEqual([{ mode: "ended", reason }, ["/admin/sandbox"], { ended: reason }, []])
        // It cannot go on as anybody.
        await failure(page.api.post("/api/workouts", { sets: 1 }))
        expect(calls()).toEqual([`GET ${path}`])
        expect(browser.shared()).toBe(saved)
    })

    it("that is an ordinary refusal reaches the screen as it is", async () => {
        browser.server.on("POST /api/routines/1/finalize", { status: 409, data: { code: "ALREADY" } })
        const cause = await failure(page.api.post("/api/routines/1/finalize", {}))
        expect([cause?.response?.status, cause?.response?.data?.code, mode().mode]).toEqual([409, "ALREADY", "active"])
    })

    it("is not used when the role ended while it was on its way", async () => {
        const answer = deferred<Reply>()
        browser.server.on("GET /api/workouts", () => answer.promise)
        const request = failure(page.api.get("/api/workouts"))
        await pass(10)
        browser.signInOwner({ uid: B })
        browser.tell(AUTH_KEY)
        answer.resolve({ data: "late" })
        expect((await request)?.code).toBe("ERR_NETWORK")
        page.accountStorage().setItem("draft", "too late")
        expect([mode(), browser.roleData()]).toEqual([{ mode: "ended", reason: "owner" }, []])
    })
})

describe("a 401", () => {
    /** Refused at once, as the server does it for a token whose time is not up. */
    const endEarly = () => browser.server.endRoles()
    /** The token is good for a minute and a second when the request leaves, and refused half a minute later. */
    const endOnTheWay = (call: string, later: Reply = { data: "after" }) => {
        sleep(14 * MINUTE - 1_000)
        browser.server.on(call, ({ token }) => {
            if (token !== first) return later
            sleep(30_000)
            return { status: 401, data: { code: "SANDBOX_TOKEN_INVALID" } }
        })
    }
    let first: string
    beforeEach(() => {
        first = page.login().token!
    })

    it.each(["GET", "POST"])("before the token's time ends the role after one %s: the data was reset or the owner signed out", async (method) => {
        endEarly()
        const cause = await failure(page.api.request({ method, url: "/api/workouts", data: {} }))
        expect(cause?.response?.status).toBe(401)
        expect([mode(), browser.went, calls()]).toEqual([{ mode: "ended", reason: "refused" }, ["/admin/sandbox"], [`${method} /api/workouts`]])
        // No new token was asked for, and the owner is signed in as before.
        expect([browser.server.entered().length, browser.shared()]).toEqual([1, saved])
        expect(toast.error).not.toHaveBeenCalled()
    })

    it("at the end of its time gets a new one, and a read is sent once more", async () => {
        endOnTheWay("GET /api/workouts")
        expect(await finish(page.api.get("/api/workouts"))).toBe("after")
        expect(browser.server.sent.map(({ call, token }) => [call, token === first])).toEqual([
            ["GET /api/workouts", true],
            ["GET /api/workouts", false],
        ])
        expect(browser.server.entered()).toHaveLength(2)
        expect(mode().mode).toBe("active")
    })

    it.each(["post", "put", "patch", "delete"] as const)("at the end of its time never sends a %s again", async (method) => {
        endOnTheWay(`${method.toUpperCase()} /api/workouts`)
        const cause = await failure(page.api.request({ method, url: "/api/workouts", data: { sets: 1, requestId: "same" } }))
        // The screen says that it does not know, as after a lost connection.
        expect([cause?.code, cause?.response]).toEqual(["ERR_NETWORK", undefined])
        expect(calls()).toEqual([`${method.toUpperCase()} /api/workouts`])
        expect([browser.server.entered().length, mode().mode]).toEqual([2, "active"])
        expect(page.login().token).not.toBe(first)
    })

    it("for the new token as well ends the role, without another try", async () => {
        endOnTheWay("GET /api/workouts", { status: 401 })
        await failure(page.api.get("/api/workouts"))
        expect([calls().length, browser.server.entered().length, mode()]).toEqual([2, 2, { mode: "ended", reason: "refused" }])
    })
})

describe("the server's other ways to say no", () => {
    it.each([
        ["SANDBOX_OWNER_ONLY", 403, "owner"],
        ["SANDBOX_NOT_READY", 409, "reset"],
    ])("%s ends the role (%d, %s)", async (code, status, reason) => {
        browser.server.on("POST /api/workouts", { status, data: { code } })
        await failure(page.api.post("/api/workouts", {}))
        expect([mode(), calls().length]).toEqual([{ mode: "ended", reason }, 1])
    })

    it("a closed route closes nothing: only that screen says so", async () => {
        browser.server.on("GET /api/trainer/new", { status: 403, data: { code: "SANDBOX_ROUTE_BLOCKED" } })
        expect((await failure(page.api.get("/api/trainer/new")))?.response?.status).toBe(403)
        expect(mode().mode).toBe("active")
    })
})
