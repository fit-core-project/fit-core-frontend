import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as exchangeRoute from "@/app/api/session/exchange/route"
import * as logoutRoute from "@/app/api/session/logout/route"
import * as refreshRoute from "@/app/api/session/refresh/route"

const HOST = "fit-core-frontend.vercel.app"
const SITE = `https://${HOST}`
const BACKEND = "https://backend.example.invalid"
const COOKIE = "__Host-fitcore_session"
const CODE = "sample-login-code_".padEnd(43, "A")
const HELD = "sample-credential-held"
const NEXT = "sample-credential-next"
const ACCESS = "sample.access.token"
const PUBLIC_FIELDS = { accessToken: ACCESS, expiresIn: 3600, sessionExpiresAt: "2027-01-28T03:00:00Z" }

const ROUTES = { exchange: exchangeRoute, refresh: refreshRoute, logout: logoutRoute }
type Action = keyof typeof ROUTES
const ACTIONS: Action[] = ["exchange", "refresh", "logout"]
const SIGN_INS = ["exchange", "refresh"] as const

const ISSUED = `${COOKIE}=${NEXT}; Path=/; Max-Age=1234567; Expires=Thu, 28 Jan 2027 03:00:00 GMT; Secure; HttpOnly; SameSite=Lax`
const NEW_COOKIE = `${COOKIE}=${NEXT}; Path=/; Max-Age=1234567; Secure; HttpOnly; SameSite=Lax`
const CLEARED_COOKIE = `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`

const backend = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const consoles = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method))

interface Overrides {
    headers?: Record<string, string | null>
    body?: BodyInit
    url?: string
}

/** A valid request for the action. A null header is left out. */
function send(action: Action, { headers = {}, body, url = `${SITE}/api/session/${action}` }: Overrides = {}) {
    const all: Record<string, string | null> = {
        host: HOST,
        origin: SITE,
        authorization: action === "exchange" ? `Bearer ${CODE}` : null,
        cookie: `fit-core-role=ROLE_USER; ${COOKIE}=${HELD}; other=1`,
        ...headers,
    }
    const kept = Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== null)
    return ROUTES[action].POST(new Request(url, { method: "POST", headers: kept, body }))
}

function session(fields: object = {}, setCookies: string[] = [ISSUED], status = 200) {
    const headers = new Headers()
    for (const line of setCookies) headers.append("set-cookie", line)
    return Response.json({ ...PUBLIC_FIELDS, ...fields }, { status, headers })
}

function sentHeaders(call = 0) {
    return Object.fromEntries(new Headers(backend.mock.calls[call][1].headers))
}

/** Our own Korean error in the contract's shape, without a cookie change and without anything secret or internal. */
async function expectFailure(response: Response, status: number, code: string) {
    expect(response.status).toBe(status)
    const body = await response.json()
    expect(Object.keys(body).sort()).toEqual(["code", "error", "message", "status"])
    expect([body.status, body.code]).toEqual([status, code])
    expect(body.message).toMatch(/[가-힣]/)
    expect(response.headers.getSetCookie()).toEqual([])
    const everything = JSON.stringify([body, [...response.headers]])
    for (const secret of [HELD, NEXT, ACCESS, CODE, "example.invalid", "evil.example"]) expect(everything).not.toContain(secret)
}

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", BACKEND)
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://unused.example.invalid")
    vi.stubGlobal("fetch", backend)
    backend.mockReset().mockImplementation(async () => session())
    for (const spy of consoles) spy.mockClear()
})

afterEach(() => {
    for (const spy of consoles) expect(spy).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

describe("session routes", () => {
    it("only answer POST", () => {
        for (const route of Object.values(ROUTES)) expect(Object.keys(route)).toEqual(["POST"])
    })

    it.each<[Action, Record<string, string>]>([
        ["exchange", { authorization: `Bearer ${CODE}`, cookie: `${COOKIE}=${HELD}` }],
        ["refresh", { cookie: `${COOKIE}=${HELD}` }],
        ["logout", { cookie: `${COOKIE}=${HELD}` }],
    ])("%s calls its one fixed backend path once, with only the contract headers", async (action, credentials) => {
        await send(action, {
            headers: {
                ...(action !== "exchange" && { authorization: "Bearer hostile" }),
                forwarded: "host=evil.example",
                "x-fitcore-sandbox": "1",
                "x-forwarded-for": "203.0.113.9",
                "x-forwarded-host": "evil.example",
                "x-forwarded-proto": "http",
                "x-http-method-override": "DELETE",
                "x-original-url": "/api/v1/admin",
                referer: "https://evil.example/?code=leak",
            },
        })
        expect(backend).toHaveBeenCalledTimes(1)
        const [url, { headers, ...init }] = backend.mock.calls[0]
        expect(url).toBe(`${BACKEND}/api/v1/auth/session/${action}`)
        expect(Object.fromEntries(new Headers(headers))).toEqual({ accept: "application/json", origin: SITE, ...credentials })
        expect(init).toEqual({ method: "POST", cache: "no-store", redirect: "manual", signal: expect.any(AbortSignal) })
    })

    it.each(SIGN_INS)("%s returns the three contract fields and keeps the credential in the cookie", async (action) => {
        const answer = session({ refreshToken: NEXT, roles: ["ROLE_ADMIN"] }, ["JSESSIONID=planted; Path=/", ISSUED])
        answer.headers.set("access-control-allow-origin", "*")
        answer.headers.set("x-backend", "1")
        backend.mockResolvedValue(answer)
        const response = await send(action)
        expect(response.status).toBe(200)
        expect(response.headers.getSetCookie()).toEqual([NEW_COOKIE])
        expect(await response.text()).toBe(JSON.stringify(PUBLIC_FIELDS))
        expect([...response.headers.keys()].sort()).toEqual(["cache-control", "content-type", "set-cookie", "x-content-type-options"])
    })

    it("logout answers 204 without a body and removes the cookie", async () => {
        backend.mockResolvedValue(new Response(null, { status: 204 }))
        const response = await send("logout")
        expect(response.status).toBe(204)
        expect(await response.text()).toBe("")
        expect(response.headers.getSetCookie()).toEqual([CLEARED_COOKIE])
    })

    it.each(ACTIONS)("%s forbids caching and adds no CORS headers, on success and on failure", async (action) => {
        for (const response of [await send(action), await send(action, { headers: { origin: "https://evil.example" } })]) {
            expect(response.headers.get("cache-control")).toBe("private, no-store")
            expect([...response.headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual([])
        }
    })
})

describe("cross-site requests", () => {
    const hostile: [string, Record<string, string | null>][] = [
        ["no origin", { origin: null }],
        ["a null origin", { origin: "null" }],
        ["another site", { origin: "https://evil.example" }],
        ["the site over http", { origin: `http://${HOST}` }],
        ["another port", { origin: `${SITE}:8443` }],
        ["a trailing slash", { origin: `${SITE}/` }],
        ["another letter case", { origin: SITE.toUpperCase() }],
        ["a longer name", { origin: `${SITE}.evil.example` }],
        ["a subdomain", { origin: `https://x.${HOST}` }],
        ["a preview deployment", { origin: "https://fit-core-frontend-git-test.vercel.app", host: "fit-core-frontend-git-test.vercel.app" }],
        ["two origins", { origin: `${SITE}, https://evil.example` }],
        ["localhost in production", { origin: "http://localhost:3000", host: "localhost:3000" }],
        ["another host", { host: "evil.example" }],
        ["another host behind a forged forwarded host", { host: "evil.example", "x-forwarded-host": HOST }],
        ["a matching pair of foreign origin and host", { origin: "https://evil.example", host: "evil.example" }],
        ["no host", { host: null }],
        ["a cross-site fetch", { "sec-fetch-site": "cross-site" }],
        ["a sibling-site fetch", { "sec-fetch-site": "same-site" }],
    ]

    it.each(ACTIONS.flatMap((action) => hostile.map(([name, headers]) => [action, name, headers] as const)))(
        "%s refuses %s before reaching the backend",
        async (action, _name, headers) => {
            await expectFailure(await send(action, { headers }), 403, "ORIGIN_NOT_ALLOWED")
            expect(backend).not.toHaveBeenCalled()
        }
    )

    it("accepts the browser's own same-origin marker", async () => {
        expect((await send("refresh", { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200)
    })

    it("accepts localhost:3000 outside production only", async () => {
        vi.stubEnv("NODE_ENV", "development")
        expect((await send("refresh", { headers: { origin: "http://localhost:3000", host: "localhost:3000" } })).status).toBe(200)
        expect(sentHeaders().origin).toBe("http://localhost:3000")
        await expectFailure(await send("refresh", { headers: { origin: "http://localhost:3001", host: "localhost:3001" } }), 403, "ORIGIN_NOT_ALLOWED")
    })
})

describe("request validation", () => {
    it.each(ACTIONS)("%s refuses a query string and any body", async (action) => {
        const bad: Overrides[] = [
            { url: `${SITE}/api/session/${action}?code=${CODE}` },
            { body: "{}" },
            { body: JSON.stringify({ code: CODE }) },
            { body: new URLSearchParams({ code: CODE }) },
            { body: "a".repeat(100_000) },
            { body: new Uint8Array([0xff]) },
        ]
        for (const request of bad) await expectFailure(await send(action, request), 400, "SESSION_MALFORMED_REQUEST")
        expect(backend).not.toHaveBeenCalled()
    })

    it.each(ACTIONS)("%s accepts the empty stream a server passes for a request without a body", async (action) => {
        const request = new Request(`${SITE}/api/session/${action}`, {
            method: "POST",
            headers: { host: HOST, origin: SITE, authorization: `Bearer ${CODE}`, cookie: `${COOKIE}=${HELD}` },
            body: "",
        })
        expect(request.body).not.toBeNull()
        expect((await ROUTES[action].POST(request)).ok).toBe(true)
    })

    it.each([
        ["nothing", null],
        ["an empty value", ""],
        ["no code", "Bearer "],
        ["another scheme", `Basic ${CODE}`],
        ["a bare code", CODE],
        ["another letter case of the scheme", `bearer ${CODE}`],
        ["two codes", `Bearer ${CODE}, Bearer ${CODE}`],
        ["a short code", `Bearer ${CODE.slice(1)}`],
        ["a long code", `Bearer ${CODE}A`],
        ["a code with a space", `Bearer ${CODE.slice(2)} A`],
        ["a code with padding", `Bearer ${CODE.slice(1)}=`],
        ["a code with a dot", `Bearer ${CODE.slice(1)}.`],
        ["an access JWT", "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJzYW1wbGUifQ.c2FtcGxl"],
        ["an unsigned JWT", "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJzYW1wbGUifQ."],
        ["a JWT as long as a code", `Bearer ${"eyJhbGciOiJub25lIn0.e30.".padEnd(43, "A")}`],
    ])("exchange never forwards %s as a login proof", async (_name, authorization) => {
        await expectFailure(await send("exchange", { headers: { authorization } }), 401, "LOGIN_PROOF_INVALID")
        expect(backend).not.toHaveBeenCalled()
    })

    it("exchange passes the proof on unchanged", async () => {
        const authorization = `Bearer ${"Zz09_-".padEnd(43, "x")}`
        await send("exchange", { headers: { authorization } })
        expect(sentHeaders().authorization).toBe(authorization)
    })

    it("a used login proof gives no access and leaves an earlier cookie alone, even if the backend sent both", async () => {
        backend.mockResolvedValue(session({ code: "LOGIN_PROOF_USED" }, [ISSUED], 409))
        await expectFailure(await send("exchange"), 409, "LOGIN_PROOF_USED")
        expect(backend).toHaveBeenCalledTimes(1)
    })
})

describe("the cookie the browser sends", () => {
    const unusable: [string, string | null][] = [
        ["no cookies", null],
        ["other cookies only", `fit-core-role=ROLE_USER; fitcore_session=${HELD}; x${COOKIE}=${HELD}`],
        ["an empty value", `${COOKIE}=`],
        ["a quoted value", `${COOKIE}="${HELD}"`],
        ["a value with a space", `${COOKIE}=a b`],
        ["an oversized value", `${COOKIE}=${"a".repeat(2049)}`],
        ["two values", `${COOKIE}=${HELD}; ${COOKIE}=other`],
    ]

    it.each(unusable)("%s: exchange goes on without it, refresh is refused, logout still removes it", async (_name, cookie) => {
        expect((await send("exchange", { headers: { cookie } })).status).toBe(200)
        expect(sentHeaders()).not.toHaveProperty("cookie")
        backend.mockClear()

        await expectFailure(await send("refresh", { headers: { cookie } }), 401, "SESSION_INVALID")
        const logout = await send("logout", { headers: { cookie } })
        expect(logout.status).toBe(204)
        expect(logout.headers.getSetCookie()).toEqual([CLEARED_COOKIE])
        expect(backend).not.toHaveBeenCalled()
    })

    it("is passed on unchanged, including = and %", async () => {
        await send("refresh", { headers: { cookie: `${COOKIE}=a+b/c%3D==` } })
        expect(sentHeaders().cookie).toBe(`${COOKIE}=a+b/c%3D==`)
    })
})

describe("the cookie the backend issues", () => {
    it.each([
        ["weaker attributes", `${COOKIE}=${NEXT}; Max-Age=1234567; Domain=evil.example; Path=/api; SameSite=None`, NEW_COOKIE],
        ["more than 30 days", `${COOKIE}=${NEXT}; Path=/; max-age=99999999`, NEW_COOKIE.replace("1234567", "2592000")],
        ["the last seconds", `${COOKIE}=${NEXT}; Path=/; Max-Age=5`, NEW_COOKIE.replace("1234567", "5")],
    ])("is always written with our protection: %s", async (_name, issued, expected) => {
        for (const action of SIGN_INS) {
            backend.mockResolvedValue(session({}, [issued]))
            expect((await send(action)).headers.getSetCookie()).toEqual([expected])
        }
    })

    it.each<[string, string[]]>([
        ["is missing", []],
        ["has another name", [ISSUED.replace(COOKIE, "fitcore_session")]],
        ["is sent twice", [ISSUED, ISSUED]],
        ["is empty", [`${COOKIE}=; Path=/; Max-Age=60`]],
        ["is a deletion", [`${COOKIE}=${NEXT}; Path=/; Max-Age=0`]],
        ["has no lifetime", [`${COOKIE}=${NEXT}; Path=/`]],
        ["has a negative lifetime", [`${COOKIE}=${NEXT}; Path=/; Max-Age=-1`]],
        ["has an invalid value", [`${COOKIE}=a b; Path=/; Max-Age=60`]],
    ])("fails the login when it %s", async (_name, setCookies) => {
        for (const action of SIGN_INS) {
            backend.mockResolvedValue(session({}, setCookies))
            await expectFailure(await send(action), 502, "SESSION_UNAVAILABLE")
        }
    })
})

describe("backend failures", () => {
    it.each<[Action, number, string | undefined, number, string]>([
        ["exchange", 401, "LOGIN_PROOF_INVALID", 401, "LOGIN_PROOF_INVALID"],
        ["exchange", 401, "ANYTHING", 401, "LOGIN_PROOF_INVALID"],
        ["exchange", 403, "ORIGIN_NOT_ALLOWED", 403, "ORIGIN_NOT_ALLOWED"],
        ["exchange", 409, "LOGIN_PROOF_USED", 409, "LOGIN_PROOF_USED"],
        ["exchange", 409, "SESSION_BUSY", 409, "SESSION_BUSY"],
        ["exchange", 409, undefined, 409, "SESSION_BUSY"],
        ["refresh", 401, "SESSION_INVALID", 401, "SESSION_INVALID"],
        ["refresh", 409, "SESSION_BUSY", 409, "SESSION_BUSY"],
        ["refresh", 409, "LOGIN_PROOF_USED", 409, "SESSION_BUSY"],
        ["logout", 409, "SESSION_BUSY", 409, "SESSION_BUSY"],
        ...ACTIONS.flatMap((action) =>
            [400, 404, 405, 415, 429, 500, 503].map((status): [Action, number, string, number, string] => [action, status, `RAW_${HELD}`, 502, "SESSION_UNAVAILABLE"])
        ),
    ])("%s turns %i %s into %i %s, hiding the backend's text and cookies", async (action, status, code, expected, expectedCode) => {
        backend.mockResolvedValue(session({ code, message: `trace ${HELD}` }, [ISSUED], status))
        await expectFailure(await send(action), expected, expectedCode)
        expect(backend).toHaveBeenCalledTimes(1)
    })

    it.each(ACTIONS)("%s understands plain-text and empty errors", async (action) => {
        backend.mockResolvedValue(new Response("Invalid CORS request", { status: 403 }))
        await expectFailure(await send(action), 403, "ORIGIN_NOT_ALLOWED")
        backend.mockResolvedValue(new Response(null, { status: 401 }))
        await expectFailure(await send(action), 401, action === "exchange" ? "LOGIN_PROOF_INVALID" : "SESSION_INVALID")
        backend.mockResolvedValue(new Response("<html>", { status: 409 }))
        await expectFailure(await send(action), 409, "SESSION_BUSY")
    })

    it.each(ACTIONS)("%s neither follows nor passes on a redirect", async (action) => {
        for (const status of [301, 302, 303, 307, 308]) {
            backend.mockClear().mockResolvedValue(new Response(null, { status, headers: { location: "https://evil.example/" } }))
            const response = await send(action)
            expect(response.headers.get("location")).toBeNull()
            await expectFailure(response, 502, "SESSION_UNAVAILABLE")
            expect(backend).toHaveBeenCalledTimes(1)
        }
    })

    it.each<[string, () => Response]>([
        ["an empty body", () => new Response("", { headers: { "set-cookie": ISSUED } })],
        ["HTML", () => new Response("<html></html>", { headers: { "set-cookie": ISSUED } })],
        ["null", () => new Response("null", { headers: { "set-cookie": ISSUED } })],
        ["no access token", () => session({ accessToken: undefined })],
        ["an access token that is not text", () => session({ accessToken: { value: ACCESS } })],
        ["an access token with a line break", () => session({ accessToken: "a\nb" })],
        ["no lifetime", () => session({ expiresIn: undefined })],
        ["a lifetime as text", () => session({ expiresIn: "3600" })],
        ["a negative lifetime", () => session({ expiresIn: -1 })],
        ["no end date", () => session({ sessionExpiresAt: undefined })],
        ["an end date that is not one", () => session({ sessionExpiresAt: NEXT })],
        ["an oversized body", () => session({ padding: "a".repeat(70_000) })],
    ])("refuses a 200 with %s and sets no cookie", async (_name, answer) => {
        for (const action of SIGN_INS) {
            backend.mockResolvedValue(answer())
            await expectFailure(await send(action), 502, "SESSION_UNAVAILABLE")
        }
    })

    it.each<[string, Error, number]>([
        ["a network error", new TypeError(`fetch failed ${BACKEND} ${HELD}`), 502],
        ["a timeout", new DOMException("The operation timed out", "TimeoutError"), 504],
    ])("reports %s once, keeps the cookie and never retries", async (_name, error, status) => {
        for (const action of ACTIONS) {
            backend.mockReset().mockRejectedValue(error)
            await expectFailure(await send(action), status, "SESSION_UNAVAILABLE")
            expect(backend).toHaveBeenCalledTimes(1)
        }
    })

    it("stops a backend that sends headers and then stalls", async () => {
        const deadline = new AbortController()
        const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal)
        backend.mockImplementation(async (_url, init) => {
            const body = new ReadableStream({ start: (stream) => init.signal?.addEventListener("abort", () => stream.error(init.signal?.reason)) })
            setTimeout(() => deadline.abort(new DOMException("The operation timed out", "TimeoutError")))
            return new Response(body)
        })
        await expectFailure(await send("refresh"), 504, "SESSION_UNAVAILABLE")
        expect(timeout).toHaveBeenCalledWith(8000)
        timeout.mockRestore()
    })
})

describe("the backend address", () => {
    it.each([
        ["nothing", ""],
        ["text", "backend"],
        ["plain http", "http://backend.example.invalid"],
        ["a localhost lookalike over http", "http://localhost.evil.example"],
        ["credentials", "https://user:secret@backend.example.invalid"],
        ["a path", `${BACKEND}/api`],
        ["a query", `${BACKEND}/?next=1`],
        ["another scheme", "file:///etc/hosts"],
    ])("refuses %s without sending anything", async (_name, value) => {
        vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", value)
        vi.stubEnv("NEXT_PUBLIC_BASE_URL", "")
        for (const action of ACTIONS) await expectFailure(await send(action), 503, "SESSION_UNAVAILABLE")
        expect(backend).not.toHaveBeenCalled()
    })

    it.each([
        ["a trailing slash", `${BACKEND}/`, "", BACKEND],
        ["the second variable", "", BACKEND, BACKEND],
        ["a backend on this machine", "http://localhost:8080", "", "http://localhost:8080"],
    ])("accepts %s", async (_name, first, second, expected) => {
        vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", first)
        vi.stubEnv("NEXT_PUBLIC_BASE_URL", second)
        expect((await send("exchange")).status).toBe(200)
        expect(backend.mock.calls[0][0]).toBe(`${expected}/api/v1/auth/session/exchange`)
    })
})
