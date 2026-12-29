import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import { NextRequest } from "next/server"
import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isAllowed, parseSeed, parseState, PERSONAS, type Method, type Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { createSandboxControl, openPersonaSession, type CloseReason } from "@/app/admin/sandbox/_lib/sandboxSession"
import { isAccountManagement, isSandboxPath, isTrainerArea } from "@/app/trainer/flag"
import { AiAccessError, isAiNotReady } from "@/lib/axios/paidAccess"
import { proxy } from "@/proxy"
import {
    BASE,
    budget,
    deferred,
    HALF_READY,
    LESSON,
    LINK_1,
    me,
    membership,
    NOT_READY,
    pt,
    READINESS,
    readiness,
    READY,
    READY_THREE,
    sandboxServer,
    SEED,
    seeded,
    type Reply,
} from "./admin-sandbox-server"

/* The sandbox below the screens: what leaves the browser, when a persona closes, and what the code may import. */

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (uid: string) => `${encode({ alg: "none" })}.${encode({ uid })}.sig`
const OWNER = { accountId: "owner-1", token: tokenFor("owner-1") }

const storage = new Map<string, string>()
const setItem = vi.fn()
const removeItem = vi.fn()
const navigate = vi.fn()
const login = (uid: string) => void storage.set("auth-storage", JSON.stringify({ state: { token: tokenFor(uid) } }))

let server: ReturnType<typeof sandboxServer>

beforeEach(() => {
    server = sandboxServer()
    vi.stubGlobal("fetch", server.fetch)
    vi.stubGlobal("window", {
        localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem, removeItem },
        location: { pathname: "/admin/sandbox", assign: navigate, replace: navigate },
    })
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", BASE)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    login("owner-1")
})
afterEach(() => {
    // In every test: whatever the server says, the real login and the page stay as they are.
    for (const effect of [setItem, removeItem, navigate]) expect(effect).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.clearAllMocks()
})

function open(persona: Persona) {
    const closed: CloseReason[] = []
    return { session: openPersonaSession({ owner: OWNER, persona, onClosed: (reason) => closed.push(reason) }), closed }
}
const rejected = { name: "SandboxClosedError" }

describe("what is sent", () => {
    it.each(PERSONAS)("names %s on every request, with the owner's token and nothing the browser adds or keeps", async (persona) => {
        const { session } = open(persona)
        await session.confirm()
        await session.getBudget()
        await session.revokeLink("link-1")
        expect(server.calls()).toEqual(["GET /api/trainer/me", "GET /api/trainer/ai-budget/me", "GET /api/trainer/me", "DELETE /api/trainer/links/link-1"])
        for (const { persona: sentAs, init } of server.sent) {
            expect(sentAs).toBe(persona)
            expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${OWNER.token}`)
            expect(init).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" })
        }
    })

    it("runs the control calls as the owner without the header, and resets only with the confirmation in the body", async () => {
        const control = createSandboxControl(OWNER)
        for (const action of ["status", "prepare", "reset"] as const) await expect(control[action]()).resolves.toEqual({ ready: true, personas: PERSONAS })
        expect(server.sent.map(({ call, persona, body }) => [call, persona, body])).toEqual([
            ["GET /api/v1/admin/sandbox", null, undefined],
            ["POST /api/v1/admin/sandbox", null, undefined],
            ["POST /api/v1/admin/sandbox/reset", null, { confirmed: true }],
        ])
    })

    it("asks for the sample records as the owner, with no header and no body at all", async () => {
        server.on(SEED, { body: seeded() })
        await expect(createSandboxControl(OWNER).seed()).resolves.toEqual({ status: "CREATED", baseDate: "2026-12-29" })
        const [{ call, persona, init }, ...more] = server.sent
        expect([call, persona, init.body, new Headers(init.headers).has("Content-Type"), more]).toEqual([SEED, null, undefined, false, []])
        expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${OWNER.token}`)
    })

    it.each<[string, Reply | (() => Promise<Reply>)]>([
        ["a conflict", { status: 409, body: { code: "SANDBOX_SEED_CONFLICT" } }],
        ["a failure", { status: 500 }],
        ["a lost answer", () => Promise.reject(new TypeError("network"))],
        ["an answer that is not the sample", { body: READY }],
    ])("asks once for the sample records after %s", async (_name, reply) => {
        server.on(SEED, reply)
        await expect(createSandboxControl(OWNER).seed()).rejects.toThrow()
        expect(server.calls()).toEqual([SEED])
    })

    it("asks for no sample records after another tab signed in as someone else", async () => {
        login("someone-else")
        await expect(createSandboxControl(OWNER).seed()).rejects.toMatchObject({ name: "SessionChangedError" })
        expect(server.sent).toEqual([])
    })

    it("sends nothing without a backend address instead of asking this web app's own origin", async () => {
        vi.stubEnv("NEXT_PUBLIC_BASE_URL", "")
        await expect(open("TRAINER").session.confirm()).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect(server.sent).toEqual([])
    })

    it("lets a role reach only its own endpoints", async () => {
        const member = open("MEMBER_1")
        await expect(member.session.listMembers()).rejects.toThrow("not allowed")
        const trainer = open("TRAINER")
        await expect(trainer.session.listApplications()).rejects.toThrow("not allowed")
        expect(server.sent).toEqual([])
    })

    it.each(["../../admin/accounts/x/role", "a/b", "a?x=1", "a#b", "", "a b", "x".repeat(65)])("refuses the id %j before the request", async (id) => {
        await expect(open("TRAINER").session.revokeLink(id)).rejects.toThrow("not allowed")
        await expect(open("TRAINER").session.decide(id, "approve")).rejects.toThrow("not allowed")
        await expect(open("MEMBER_1").session.cancelApplication(id)).rejects.toThrow("not allowed")
        expect(server.sent).toEqual([])
    })

    it("never allows admin, sign-in or withdrawal paths, or another host", () => {
        for (const persona of PERSONAS) {
            for (const path of ["/api/v1/admin/sandbox/reset", "/api/v1/admin/sandbox/seed", "/api/admin/ai-budget", "/api/v1/auth/x", "/api/profile/me", "/api/v1/ai/readiness", `${BASE}/api/trainer/me`, "//evil.example/api/trainer/me"]) {
                for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) expect(isAllowed(persona, method, path)).toBe(false)
            }
        }
    })
})

describe("the requests of the PT and routine screens", () => {
    const raw = (data: unknown) => data
    const CONSENT = "/api/trainer/privacy/consents/SENSITIVE"

    it.each<[Method, string, Persona]>([
        ["GET", "/api/trainer/links", "TRAINER"],
        ["GET", "/api/routines/finals?page=0&size=20", "MEMBER_1"],
        ["POST", `${pt(LINK_1)}/appointments`, "TRAINER"],
        ["PUT", CONSENT, "MEMBER_2"],
        ["DELETE", `/api/trainer/shares/${LESSON}`, "MEMBER_1"],
    ])("sends %s %s once, right after the server answered as %s", async (method, path, persona) => {
        const body = method === "GET" ? undefined : { synthetic: true }
        server.on(`${method} ${path}`, { body: { done: true } })
        await expect(open(persona).session.call(method, path, raw, { body })).resolves.toEqual({ done: true })
        expect(server.trail()).toEqual([`${persona} GET /api/trainer/me`, `${persona} ${method} ${path}`])
        expect(server.sent[1].body).toEqual(body)
    })

    it.each<[Persona, Method, string]>([
        ["MEMBER_1", "POST", `${pt(LINK_1)}/appointments`],
        ["MEMBER_1", "GET", `/api/trainer/shares/received/${LINK_1}`],
        ["TRAINER", "POST", `${pt(LINK_1)}/appointments/${LESSON}/accept`],
        ["TRAINER", "PUT", CONSENT],
        ["TRAINER", "GET", "/api/workouts/recent?page=0&size=10"],
        ["TRAINER", "PATCH", `/api/routines/drafts/${LESSON}`],
        ["MEMBER_2", "GET", "/api/routines/finals?page=0&size=20&userId=1"],
        ["MEMBER_2", "GET", "/api/v1/ai/readiness"],
    ])("refuses %s %s %s before anything is sent, and stays open", async (persona, method, path) => {
        const { session, closed } = open(persona)
        await expect(session.call(method, path, raw)).rejects.toThrow("not allowed")
        expect([server.sent, closed]).toEqual([[], []])
    })

    it("changes nothing when the server stops answering as the persona", async () => {
        server.on("GET /api/trainer/me", { body: me(null), echo: null })
        const { session, closed } = open("MEMBER_1")
        await expect(session.call("PUT", CONSENT, raw, { body: {} })).rejects.toMatchObject(rejected)
        expect([server.calls(), closed]).toEqual([["GET /api/trainer/me"], ["notSandboxed"]])
    })

    it.each<[string, string | null]>([
        ["no echo", null],
        ["the echo of another persona", "MEMBER_2"],
    ])("drops an answer with %s before it is read, and closes", async (_name, echo) => {
        server.on("GET /api/trainer/links", { body: [{ partnerAlias: "실제 트레이너" }], echo })
        const { session, closed } = open("MEMBER_1")
        const parse = vi.fn()
        await expect(session.call("GET", "/api/trainer/links", parse)).rejects.toMatchObject(rejected)
        expect(parse).not.toHaveBeenCalled()
        expect(closed).toEqual(["notSandboxed"])
    })

    it("does not repeat a change that failed or whose answer was lost", async () => {
        for (const answer of [{ status: 500 }, () => Promise.reject(new TypeError("network"))]) {
            server.sent.length = 0
            server.on(`PUT ${CONSENT}`, answer)
            await expect(open("MEMBER_1").session.call("PUT", CONSENT, raw, { body: {} })).rejects.toMatchObject({ name: "SandboxRequestError" })
            expect(server.calls()).toEqual(["GET /api/trainer/me", `PUT ${CONSENT}`])
        }
    })
})

describe("a server that does not apply the persona", () => {
    it.each<[string, Reply]>([
        ["the owner's own answer", { body: me(null) }],
        ["the owner's own answer with an echo of another persona", { body: me(null), echo: "MEMBER_2" }],
        ["the right role without an echo", { body: me("MEMBER_1"), echo: null }],
        ["the echo with the owner's answer", { body: me(null), echo: "MEMBER_1" }],
        ["the echo with owner true", { body: { ...me("MEMBER_1"), owner: true } }],
        ["the echo without owner", { body: { role: "MEMBER" } }],
        ["the other role", { body: me("TRAINER") }],
        ["a page instead of JSON", { body: "<html></html>" }],
        ["an empty answer", {}],
    ])("closes before any write: %s", async (_name, reply) => {
        server.on("GET /api/trainer/me", reply)
        const { session, closed } = open("MEMBER_1")
        await expect(session.apply("CODE")).rejects.toMatchObject(rejected)
        expect(server.calls()).toEqual(["GET /api/trainer/me"])
        expect(closed).toEqual(["notSandboxed"])
        // It stays closed: no second try, on any call.
        await expect(session.getBudget()).rejects.toMatchObject(rejected)
        await expect(session.confirm()).rejects.toMatchObject(rejected)
        expect(server.sent).toHaveLength(1)
    })

    it.each([200, 404, 500, 502])("drops a %d answer without an echo and closes", async (status) => {
        server.on("GET /api/trainer/members/applications", { status, body: [membership("real", "ACTIVE", "실제 트레이너")], echo: null })
        const { session, closed } = open("MEMBER_1")
        await expect(session.listApplications()).rejects.toMatchObject(rejected)
        expect(closed).toEqual(["notSandboxed"])
    })

    it("asks again before each write, so a server that stops applying it gets no second one", async () => {
        const { session, closed } = open("TRAINER")
        await session.issueCode()
        server.on("GET /api/trainer/me", { body: me(null), echo: null })
        await expect(session.revokeCode()).rejects.toMatchObject(rejected)
        expect(server.calls()).toEqual(["GET /api/trainer/me", "POST /api/trainer/members/code", "GET /api/trainer/me"])
        expect(closed).toEqual(["notSandboxed"])
    })
})

describe("refusals and failures", () => {
    it.each<[CloseReason, Reply]>([
        ["unauthorized", { status: 401 }],
        ["forbidden", { status: 403, body: { code: "SANDBOX_OWNER_ONLY" } }],
        ["forbidden", { status: 403, body: { code: "SANDBOX_ROUTE_BLOCKED" } }],
        ["notReady", { status: 409, body: { code: "SANDBOX_NOT_READY" } }],
        ["notSandboxed", { status: 400, body: { code: "SANDBOX_HEADER_INVALID" } }],
    ])("closes the persona as %s for %j", async (reason, reply) => {
        server.on("GET /api/trainer/members", { ...reply, echo: null })
        const { session, closed } = open("TRAINER")
        await expect(session.listMembers()).rejects.toMatchObject(rejected)
        expect(closed).toEqual([reason])
        await expect(session.listMembers()).rejects.toMatchObject(rejected)
        expect(server.sent).toHaveLength(1)
    })

    it("reports one closing for calls that fail together", async () => {
        server.on("GET /api/trainer/members", { status: 403 })
        server.on("GET /api/trainer/members/capacity", { status: 403 })
        const { session, closed } = open("TRAINER")
        await Promise.allSettled([session.listMembers(), session.getCapacity(), session.getBudget()])
        expect(closed).toEqual(["forbidden"])
    })

    it.each<[number, string]>([
        [409, "CONFLICT"],
        [429, "AI_RATE_LIMIT"],
        [500, "C999"],
    ])("sends a write that got %d once and stays open", async (status, code) => {
        server.on("POST /api/trainer/members/applications", { status, body: { code, message: "RAW" } })
        const { session, closed } = open("MEMBER_2")
        const failure = await session.apply("SECRET-CODE").catch((cause: unknown) => cause)
        expect(failure).toMatchObject({ response: { status, data: { code } } })
        // The error keeps no server text, code, token or request.
        expect(JSON.stringify(failure) + String(failure)).not.toMatch(/RAW|SECRET-CODE|Bearer|sig/)
        expect(server.calls().filter((call) => call.startsWith("POST"))).toHaveLength(1)
        expect(closed).toEqual([])
    })

    it("sends a write once when the answer is lost", async () => {
        server.on("POST /api/trainer/members/code", () => Promise.reject(new TypeError("network")))
        const { session } = open("TRAINER")
        await expect(session.issueCode()).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect(server.calls().filter((call) => call.startsWith("POST"))).toHaveLength(1)
    })

    it.each([[{ ...READY, personas: READY.personas.slice(1) }], [{ ready: true, personas: [] }], [{ ...NOT_READY, personas: READY.personas }], [{ ready: "true" }], [null], [[]]])(
        "does not accept the state %j",
        (state) => expect(() => parseState(state)).toThrow("sandbox"),
    )

    it("reads the state before and after the accounts exist, with three of them or all eleven", () => {
        const three = ["TRAINER", "MEMBER_1", "MEMBER_2"]
        expect([NOT_READY, HALF_READY, READY_THREE, READY].map(parseState)).toEqual([
            { ready: false, personas: [] },
            { ready: false, personas: three },
            { ready: true, personas: three },
            { ready: true, personas: PERSONAS },
        ])
        expect([PERSONAS.length, PERSONAS[0], PERSONAS.at(-1)]).toEqual([11, "TRAINER", "MEMBER_10"])
        const swapped = [READY.personas[1], READY.personas[0], READY.personas[2]]
        expect(() => parseState({ ready: true, personas: swapped })).toThrow()
    })

    it.each<[string, unknown[]]>([
        ["four accounts", READY.personas.slice(0, 4)],
        ["ten accounts", READY.personas.slice(0, 10)],
        ["an eleventh member", [...READY.personas, { key: "MEMBER_11", role: "MEMBER" }]],
        ["one member twice", [...READY.personas.slice(0, 10), READY.personas[9]]],
        ["a member with another role", READY.personas.map((item) => (item.key === "MEMBER_7" ? { ...item, role: "TRAINER" } : item))],
        ["a key that is nearly right", READY.personas.map((item) => (item.key === "MEMBER_7" ? { ...item, key: "MEMBER_07" } : item))],
        ["an entry that is no account", [...READY.personas.slice(0, 10), null]],
    ])("accepts no state with %s, ready or not", (_name, personas) => {
        for (const ready of [true, false]) expect(() => parseState({ ready, personas })).toThrow("sandbox")
    })

    it("accepts only the known sample of all ten members as an answer", () => {
        expect(parseSeed(seeded({ status: "EXISTS", baseDate: "2028-02-29" }))).toEqual({ status: "EXISTS", baseDate: "2028-02-29" })
        const wrong = [
            { status: "created" }, { status: undefined }, { members: 9 }, { members: "10" }, { version: "coach-2" }, { version: undefined },
            { baseDate: "2026-02-30" }, { baseDate: "2026-13-01" }, { baseDate: "2026-12-29T00:00:00Z" }, { baseDate: "29.12.2026" }, { baseDate: null },
        ]
        for (const patch of wrong) expect(() => parseSeed(seeded(patch)), JSON.stringify(patch)).toThrow("sandbox seed")
        for (const data of [null, [], "CREATED", {}]) expect(() => parseSeed(data)).toThrow("sandbox seed")
    })
})

describe("one person at a time", () => {
    it("sends nothing after another tab signed in as someone else", async () => {
        const { session, closed } = open("TRAINER")
        login("someone-else")
        await expect(session.confirm()).rejects.toMatchObject(rejected)
        await expect(createSandboxControl(OWNER).reset()).rejects.toMatchObject({ name: "SessionChangedError" })
        expect(server.sent).toEqual([])
        expect(closed).toEqual(["account"])
    })

    it("drops an answer that arrives after the login changed", async () => {
        const late = deferred<Reply>()
        server.on("GET /api/trainer/members", () => late.promise)
        const { session, closed } = open("TRAINER")
        const list = session.listMembers()
        login("someone-else")
        late.resolve({ body: [] })
        await expect(list).rejects.toMatchObject(rejected)
        expect(closed).toEqual(["account"])
    })

    it("cancels and drops what is on its way when the persona is left, without reporting a failure", async () => {
        const late = deferred<Reply>()
        server.on("GET /api/trainer/members", () => late.promise)
        const { session, closed } = open("TRAINER")
        const list = session.listMembers()
        session.close()
        expect(server.sent[0].init.signal?.aborted).toBe(true)
        late.resolve({ body: [] })
        await expect(list).rejects.toMatchObject(rejected)
        expect(closed).toEqual([])
    })

    it("drops an answer that was already here when the persona was left, so the cancel came too late", async () => {
        const late = deferred<unknown>()
        const session = openPersonaSession({ owner: OWNER, persona: "TRAINER", onClosed: () => {}, send: () => late.promise })
        const list = session.listMembers()
        late.resolve([membership("late", "ACTIVE", "늦은 회원")])
        session.close()
        await expect(list).rejects.toMatchObject(rejected)
    })

    it("does not send the write when the persona was left during the check", async () => {
        const late = deferred<Reply>()
        server.on("GET /api/trainer/me", () => late.promise)
        const { session } = open("TRAINER")
        const write = session.issueCode()
        session.close()
        late.resolve({ body: me("TRAINER") })
        await expect(write).rejects.toMatchObject(rejected)
        expect(server.calls()).toEqual(["GET /api/trainer/me"])
    })
})

describe("AI", () => {
    const parse = (persona: Persona = "MEMBER_1") => open(persona).session.parseDiet("점심에 제육볶음", new AbortController().signal)
    const GENERATE = "/api/routines/generate"
    /** Without the `ai` flag on purpose: the path alone has to be enough. */
    const generate = (session = open("MEMBER_1").session) => session.call("POST", GENERATE, (data) => data, { body: { synthetic: true } })
    /** Everything before the paid request. Readiness is the owner's, without the header. */
    const CHECKS = ["MEMBER_1 GET /api/trainer/me", `owner ${READINESS}`, "MEMBER_1 GET /api/trainer/ai-budget/me"]
    const paid = () => server.calls().filter((call) => call.startsWith("POST"))

    it("asks for the persona, the readiness as the owner and then the allowance, before the one request", async () => {
        const missing = { amount: null, unit: null, carbs_g: null, fat_g: null, meal_type: null, time_of_day: null, source: null }
        const meal = { food_name: "제육볶음", kcal: 520.4, protein_g: 31, ...missing }
        await expect(parse()).resolves.toEqual({ items: [{ name: "제육볶음", kcal: 520.4, proteinG: 31, meal }], fallback: false })
        expect(server.trail()).toEqual([...CHECKS, "MEMBER_1 POST /api/ai/parse-diet"])
        expect(server.sent[3].body).toEqual({ text: "점심에 제육볶음" })
        // Signed in, but not as the persona.
        const headers = new Headers(server.sent[1].init.headers)
        expect([headers.get("Authorization"), headers.has("X-FitCore-Sandbox")]).toEqual([`Bearer ${OWNER.token}`, false])
    })

    it("asks all of it again for every request, also for a paid path that was not marked as one", async () => {
        const { session } = open("MEMBER_1")
        await generate(session)
        await generate(session)
        const once = [...CHECKS, `MEMBER_1 POST ${GENERATE}`]
        expect(server.trail()).toEqual([...once, ...once])
    })

    it.each<[string, Reply, boolean]>([
        ["says no", { body: readiness() }, true],
        ["is ready for other features only", { body: readiness("WORKOUT", "SUPPLEMENT") }, true],
        ["refuses with AI_NOT_READY", { status: 503, body: { code: "AI_NOT_READY" } }, true],
        ["is not there", { status: 404 }, false],
        ["does not know the login", { status: 401 }, false],
        ["refuses the login", { status: 403 }, false],
        ["fails", { status: 500 }, false],
        ["has no list", { body: { paidReady: true } }, false],
        ["is a page", { body: "<html></html>" }, false],
        ["answers with text for true", { body: { paidReady: "true", readyFeatures: ["ROUTINE", "DIET"] } }, false],
    ])("pays for nothing when the readiness %s, and keeps the persona open", async (_name, reply, stated) => {
        server.on(READINESS, reply)
        const { session, closed } = open("MEMBER_1")
        for (const request of [() => session.parseDiet("점심", new AbortController().signal), () => generate(session)]) {
            const failure = await request().catch((cause: unknown) => cause)
            expect(failure).toBeInstanceOf(AiAccessError)
            // Only a stated outage may promise that nothing was counted.
            expect(isAiNotReady(failure)).toBe(stated)
        }
        // One question each, and not even the allowance after it.
        expect(server.trail()).toEqual([...CHECKS.slice(0, 2), ...CHECKS.slice(0, 2)])
        expect(closed).toEqual([])
        await expect(session.getBudget()).resolves.toMatchObject({ enabled: true })
    })

    it("asks per feature", async () => {
        server.on(READINESS, { body: readiness("DIET") })
        await expect(parse()).resolves.toMatchObject({ fallback: false })
        await expect(generate()).rejects.toBeInstanceOf(AiAccessError)
        expect(paid()).toEqual(["POST /api/ai/parse-diet"])
    })

    it.each<[string, string]>([
        ["the readiness", READINESS],
        ["the allowance", "GET /api/trainer/ai-budget/me"],
    ])("pays for nothing when it is cancelled during %s", async (_name, step) => {
        const cancel = new AbortController()
        server.on(step, () => {
            cancel.abort()
            return { body: step === READINESS ? readiness("DIET") : budget() }
        })
        await expect(open("MEMBER_1").session.parseDiet("점심", cancel.signal)).rejects.toMatchObject({ code: "ERR_CANCELED" })
        expect(server.calls().at(-1)).toBe(step)
    })

    it("pays for nothing after another tab signed in during the check", async () => {
        server.on(READINESS, () => {
            login("someone-else")
            return { body: readiness("DIET") }
        })
        const { session, closed } = open("MEMBER_1")
        await expect(session.parseDiet("점심", new AbortController().signal)).rejects.toMatchObject(rejected)
        expect([paid(), closed]).toEqual([[], ["account"]])
    })

    it.each<[CloseReason, Reply]>([
        ["notSandboxed", { body: budget(), echo: null }],
        ["forbidden", { status: 403, body: { code: "SANDBOX_ROUTE_BLOCKED" } }],
    ])("closes the persona as %s when the allowance is not the persona's own", async (reason, reply) => {
        server.on("GET /api/trainer/ai-budget/me", reply)
        const { session, closed } = open("MEMBER_1")
        await expect(generate(session)).rejects.toMatchObject(rejected)
        expect([paid(), closed]).toEqual([[], [reason]])
    })

    it.each<[string, object, string]>([
        ["used up", { limits: [{ feature: "DIET", limit: 10, used: 10, remaining: 0 }] }, "dailyLimit"],
        ["over the daily limit", { blockReason: "AI_RATE_LIMIT" }, "dailyLimit"],
        ["stopped", { blockReason: "BUDGET_STOP" }, "paidUnavailable"],
        ["switched off", { enabled: false }, "paidUnavailable"],
        ["about another day", { dayKst: "2020-01-01" }, "paidUnavailable"],
        ["unreadable", { limits: null }, "paidUnavailable"],
        ["the unlimited owner's", { unlimited: true, quotaScope: "MASTER" }, "paidUnavailable"],
        ["another account's", { quotaScope: "ACCOUNT" }, "paidUnavailable"],
        ["of an unknown scope", { unlimited: undefined, quotaScope: undefined }, "paidUnavailable"],
    ])("sends no text while the allowance is %s", async (_name, patch, reason) => {
        server.on("GET /api/trainer/ai-budget/me", { body: budget(patch) })
        const failure = await parse().catch((cause: unknown) => cause)
        expect(failure).toBeInstanceOf(AiAccessError)
        expect(failure).toMatchObject({ reason, notReady: false })
        expect(server.trail()).toEqual(CHECKS)
    })

    it.each<[string, Reply | (() => Promise<Reply>)]>([
        ["fails", { status: 503 }],
        ["is a page", { body: "<html></html>" }],
        ["is lost", () => Promise.reject(new TypeError("network"))],
    ])("sends no text when the allowance %s", async (_name, reply) => {
        server.on("GET /api/trainer/ai-budget/me", reply)
        await expect(parse()).rejects.toMatchObject({ reason: "paidUnavailable", notReady: false })
        expect(server.trail()).toEqual(CHECKS)
    })
})

describe("isolation of the code", () => {
    const ROOT = resolve(__dirname, "..")
    const SANDBOX = resolve(ROOT, "app/admin/sandbox")
    /** The owner check and the way into the real screens use the real login. The retired panel may not. */
    const OWNER_CHECK = ["page.tsx", "_components/OwnerGate.tsx", "_components/RoleSwitch.tsx", "_components/SandboxGate.tsx", "_lib/useOwnerLogin.ts"]
    const files = readdirSync(SANDBOX, { recursive: true, encoding: "utf8" })
        .map((name) => name.replace(/\\/g, "/"))
        .filter((name) => /\.tsx?$/.test(name))
    const isolated = files.filter((name) => !OWNER_CHECK.includes(name))

    /** What is left to load once TypeScript has erased the types. */
    const compilerOptions = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve }
    const imports = (file: string) => {
        if (file.endsWith(".d.ts")) return []
        const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions, fileName: file })
        return ts.preProcessFile(outputText, true, true).importedFiles.map(({ fileName }) => fileName)
    }
    const locate = (from: string, name: string) => {
        if (!/^(?:@\/|\.)/.test(name)) return null
        const base = name.startsWith("@/") ? resolve(ROOT, name.slice(2)) : resolve(dirname(from), name)
        const found = [base, `${base}.ts`, `${base}.tsx`, `${base}.d.ts`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => /\.tsx?$/.test(path) && existsSync(path))
        if (!found) throw new Error(`cannot resolve ${name}`)
        return found
    }

    it("cannot reach the real account's HTTP client, login or cache from anything below the owner check", () => {
        const seen = new Set<string>()
        const packages = new Set<string>()
        const visit = (file: string) => {
            if (seen.has(file)) return
            seen.add(file)
            for (const name of imports(file)) {
                const next = locate(file, name)
                if (next) visit(next)
                else packages.add(name)
            }
        }
        for (const name of isolated) visit(resolve(SANDBOX, name))
        const reached = [...seen].map((file) => relative(ROOT, file).replace(/\\/g, "/"))
        // The walk works: it reaches files outside the sandbox.
        expect(reached).toContain("app/trainer/session.ts")
        // Both panels are part of it.
        expect(reached).toEqual(expect.arrayContaining(["app/admin/sandbox/pt/index.tsx", "app/admin/sandbox/routines/index.tsx"]))
        expect(reached).not.toContain("lib/axios/AxiosController.ts")
        expect(reached.filter((file) => /^(store|lib\/api|services|repositories)\//.test(file))).toEqual([])
        expect([...packages]).not.toContain("@tanstack/react-query")
    })

    it("keeps nothing in the browser and never navigates by code", () => {
        expect(isolated.length).toBeGreaterThan(8)
        for (const name of files) {
            const source = readFileSync(resolve(SANDBOX, name), "utf8")
            expect([name, source.match(/localStorage|sessionStorage|indexedDB|document\.cookie|setToken|logout\(|useRouter|location\.|console\./)]).toEqual([name, null])
        }
    })
})

describe("the route", () => {
    const visit = (path: string, cookie?: string) => proxy(new NextRequest(`https://app.example.invalid${path}`, { headers: cookie ? { cookie } : {} }))

    it("needs a login and is left to its own owner check, only while the feature is on", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        for (const path of ["/admin/sandbox", "/admin/sandbox/"]) {
            expect([isSandboxPath(path), isAccountManagement(path), isTrainerArea(path)]).toEqual([true, true, true])
            expect(visit(path).headers.get("location")).toBeNull()
        }
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect([isAccountManagement("/admin/sandbox"), isTrainerArea("/admin/sandbox")]).toEqual([false, false])
        expect(visit("/admin/sandbox").headers.get("location")).toContain("/login")
    })

    it("does not open lookalikes", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        for (const path of ["/admin/sandboxx", "/admin/sandbox-1", "/x/admin/sandbox", "/admin"]) {
            expect([isSandboxPath(path), isAccountManagement(path)]).toEqual([false, false])
        }
        expect(visit("/admin/sandboxx", "fit-core-role=ROLE_USER").headers.get("location")).toBe("https://app.example.invalid/")
    })
})
