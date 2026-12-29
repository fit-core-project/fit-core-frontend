import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST as exchangeRoute } from "@/app/api/session/exchange/route"
import { POST as logoutRoute } from "@/app/api/session/logout/route"
import { POST as refreshRoute } from "@/app/api/session/refresh/route"
import { PENDING_LOGOUT_KEY, isLoginCode, isLogoutPending, postSession, sendLogout } from "@/lib/session/sessionApi"
import { isSameLogin, isTokenExpired } from "@/lib/session/token"

// Every value here is made up, and no request leaves the process.
const CODE = "Synthetic_code-".padEnd(43, "x")

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
/** Shaped like the tokens of the backend. The browser only reads them, so the signature does not have to be real. */
const jwt = (claims: object) => `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url(claims)}.synthetic-signature`
const issuedAt = Math.floor(Date.now() / 1000)
const account = (uid: string, iat = issuedAt) => jwt({ uid, sub: `${uid}-login`, auth: "ROLE_MEMBER", iat, exp: iat + 3600 })
const ACCESS = account("synthetic-uid-1")
const RENEWED = account("synthetic-uid-1", issuedAt + 60)
const SOMEONE_ELSE = account("synthetic-uid-2")

type Fetch = (url: string, init: RequestInit) => Promise<Response>

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe("login code", () => {
    it("is exactly 43 base64url characters", () => {
        expect(isLoginCode(CODE)).toBe(true)
    })

    it.each([
        ["null", null],
        ["missing", undefined],
        ["empty", ""],
        ["one short", CODE.slice(1)],
        ["one long", `${CODE}x`],
        ["an access token", ACCESS],
        ["padded base64", `${CODE.slice(1)}=`],
        ["ending in a line break", `${CODE}\n`],
        ["with a space", `${CODE.slice(1)} `],
    ])("is not a value that is %s", (_, value) => {
        expect(isLoginCode(value)).toBe(false)
    })
})

describe("session call on the wire", () => {
    const stub = (answer: Fetch) => {
        const fetchMock = vi.fn(answer)
        vi.stubGlobal("fetch", fetchMock)
        return fetchMock
    }
    const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status })

    it.each([
        ["exchange", CODE, [["authorization", `Bearer ${CODE}`]]],
        ["refresh", undefined, []],
        ["logout", undefined, []],
    ] as const)("%s is a same-origin POST without a body and with no header but the code", async (action, code, headers) => {
        const fetchMock = stub(json(200, { accessToken: ACCESS }))
        await postSession(action, code)

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe(`/api/session/${action}`)
        expect(init).toMatchObject({
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            referrerPolicy: "strict-origin",
            keepalive: action === "logout",
        })
        expect(init.mode).toBeUndefined()

        // Read back from a real Request, which would add a Content-Type of its own if there were a body.
        const sent = new Request(`http://localhost:3000${url}`, init)
        expect(sent.body).toBeNull()
        expect([...sent.headers]).toEqual(headers)
    })

    it.each([
        ["exchange", 409, { code: "LOGIN_PROOF_USED" }, "used"],
        ["exchange", 409, { code: "SESSION_BUSY" }, "unavailable"],
        ["exchange", 409, { code: "SOMETHING_ELSE" }, "unavailable"],
        ["exchange", 409, null, "unavailable"],
        ["exchange", 401, { code: "LOGIN_PROOF_INVALID" }, "denied"],
        ["refresh", 409, { code: "SESSION_BUSY" }, "unavailable"],
        ["refresh", 401, { code: "SESSION_INVALID" }, "denied"],
        ["refresh", 403, { code: "ORIGIN_NOT_ALLOWED" }, "unavailable"],
        ["logout", 409, { code: "SESSION_BUSY" }, "unavailable"],
        ["logout", 502, { code: "SESSION_UNAVAILABLE" }, "unavailable"],
    ] as const)("%s %i %j is %s, after one call", async (action, status, body, kind) => {
        const fetchMock = stub(json(status, body))
        expect(await postSession(action, action === "exchange" ? CODE : undefined)).toEqual({ kind })
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it.each([
        ["no token", {}],
        ["nothing", null],
        ["a token that is not a string", { accessToken: 1 }],
        ["a token that is not a JWT", { accessToken: "synthetic-access" }],
        ["a token of no account", { accessToken: jwt({ exp: issuedAt + 3600 }) }],
        ["a token with a blank uid", { accessToken: jwt({ uid: " ", exp: issuedAt + 3600 }) }],
    ])("calls an accepted answer with %s unreadable, not a login", async (_, body) => {
        stub(json(200, body))
        expect(await postSession("exchange", CODE)).toEqual({ kind: "unreadable" })
        expect(await postSession("refresh")).toEqual({ kind: "unreadable" })
    })

    it("does not take a 409 without readable JSON for a used code", async () => {
        stub(async () => new Response("<html>", { status: 409 }))
        expect(await postSession("exchange", CODE)).toEqual({ kind: "unavailable" })
    })

    it.each([
        ["exchange", 30_000],
        ["refresh", 15_000],
        ["logout", 15_000],
    ] as const)("%s gives up after %i ms without rejecting", async (action, limit) => {
        vi.useFakeTimers()
        stub((_, init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))))
        const settled = vi.fn()
        void postSession(action, action === "exchange" ? CODE : undefined).then(settled, settled)
        await vi.advanceTimersByTimeAsync(limit - 1)
        expect(settled).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(settled).toHaveBeenCalledWith({ kind: "unavailable" })
    })
})

describe("client and real route handlers together", () => {
    const COOKIE = "__Host-fitcore_session"
    const BACKEND = "https://backend.invalid"
    const ROUTES: Record<string, (request: Request) => Promise<Response>> = {
        "/api/session/exchange": exchangeRoute,
        "/api/session/refresh": refreshRoute,
        "/api/session/logout": logoutRoute,
    }

    /** The one cookie of the browser. Like the real one, it is out of reach for the client. */
    let jar: string | undefined
    let pageOrigin: string
    let backendCalls: { path: string; headers: Record<string, string>; body: unknown }[]
    let unexpected: string[]
    let backend: (path: string) => Response

    const conflict = (code: string) => Response.json({ status: 409, code }, { status: 409 })
    const issue = (accessToken: string, credential: string) =>
        Response.json(
            { accessToken, expiresIn: 3600, sessionExpiresAt: "2027-01-28T03:00:00Z" },
            { headers: { "Set-Cookie": `${COOKIE}=${credential}; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax` } },
        )

    /** What a browser does around fetch(): it adds Origin, Host, Sec-Fetch-Site and the cookie, and keeps Set-Cookie. */
    const browserFetch: Fetch = async (url, init) => {
        const request = new Request(new URL(url, pageOrigin), init)
        request.headers.set("origin", pageOrigin)
        request.headers.set("host", new URL(pageOrigin).host)
        request.headers.set("sec-fetch-site", "same-origin")
        if (jar) request.headers.set("cookie", `other=1; ${COOKIE}=${jar}`)
        const response = await ROUTES[url](request)
        for (const line of response.headers.getSetCookie()) {
            const value = line.slice(COOKIE.length + 1).split(";")[0]
            jar = /Max-Age=0;/.test(line) ? undefined : value
        }
        return response
    }

    beforeEach(() => {
        jar = undefined
        pageOrigin = "http://localhost:3000"
        backendCalls = []
        unexpected = []
        vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", BACKEND)
        vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
            if (url in ROUTES) return browserFetch(url, init)
            if (!url.startsWith(`${BACKEND}/api/v1/auth/session/`)) {
                unexpected.push(url)
                throw new Error("unexpected request")
            }
            const path = url.slice(`${BACKEND}/api/v1/auth/session/`.length)
            backendCalls.push({ path, headers: Object.fromEntries(new Headers(init.headers)), body: init.body })
            return backend(path)
        })
    })
    afterEach(() => expect(unexpected).toEqual([]))

    it("signs in, renews and signs out with the cookie alone after the exchange", async () => {
        backend = (path) => {
            if (path === "exchange") return issue(ACCESS, "credential-1")
            if (path === "refresh") return issue(RENEWED, "credential-2")
            return new Response(null, { status: 204 })
        }

        expect(await postSession("exchange", CODE)).toEqual({ kind: "token", token: ACCESS })
        expect(jar).toBe("credential-1")
        expect(await postSession("refresh")).toEqual({ kind: "token", token: RENEWED })
        expect(jar).toBe("credential-2")
        expect(await postSession("logout")).toEqual({ kind: "done" })
        expect(jar).toBeUndefined()

        // The renewed token is another string, but still the same login to the rest of the app.
        expect(RENEWED).not.toBe(ACCESS)
        expect(isSameLogin(ACCESS, RENEWED)).toBe(true)
        expect(isTokenExpired(RENEWED)).toBe(false)

        const common = { accept: "application/json", origin: "http://localhost:3000" }
        expect(backendCalls).toEqual([
            { path: "exchange", headers: { ...common, authorization: `Bearer ${CODE}` }, body: undefined },
            { path: "refresh", headers: { ...common, cookie: `${COOKIE}=credential-1` }, body: undefined },
            { path: "logout", headers: { ...common, cookie: `${COOKIE}=credential-2` }, body: undefined },
        ])
    })

    it("does not sign in with a used code, even next to a cookie that would still work", async () => {
        jar = "credential-of-someone-else"
        backend = (path) => (path === "exchange" ? conflict("LOGIN_PROOF_USED") : issue(SOMEONE_ELSE, "credential-3"))

        expect(await postSession("exchange", CODE)).toEqual({ kind: "used" })
        expect(backendCalls.map(({ path }) => path)).toEqual(["exchange"])
        expect(jar).toBe("credential-of-someone-else")
    })

    it("does not repeat a busy exchange, and tells a caller who does that the code is spent", async () => {
        jar = "credential-of-someone-else"
        backend = () => conflict("SESSION_BUSY")
        expect(await postSession("exchange", CODE)).toEqual({ kind: "unavailable" })
        expect(backendCalls).toHaveLength(1)

        // The backend takes the code before it can be busy, so the same code is refused from then on.
        backend = () => conflict("LOGIN_PROOF_USED")
        expect(await postSession("exchange", CODE)).toEqual({ kind: "used" })
        expect(backendCalls.map(({ path }) => path)).toEqual(["exchange", "exchange"])
        expect(jar).toBe("credential-of-someone-else")
    })

    it.each([
        ["an access token", ACCESS],
        ["a short code", CODE.slice(1)],
        ["no code", undefined],
    ])("never lets %s reach the backend as a login, even if the caller did not check it", async (_, code) => {
        jar = "credential-1"
        backend = () => issue(ACCESS, "credential-2")
        expect(await postSession("exchange", code)).toEqual({ kind: "denied" })
        expect(backendCalls).toEqual([])
        expect(jar).toBe("credential-1")
    })

    it.each([
        ["exchange", () => new Response(null, { status: 401 }), "denied"],
        ["refresh", () => new Response(null, { status: 401 }), "denied"],
        ["refresh", () => conflict("SESSION_BUSY"), "unavailable"],
        ["refresh", () => conflict("LOGIN_PROOF_USED"), "unavailable"],
        ["refresh", () => new Response("down", { status: 500 }), "unavailable"],
        ["logout", () => { throw new TypeError("no connection") }, "unavailable"],
    ] as const)("keeps the cookie when %s fails (case %#)", async (action, answer, kind) => {
        jar = "credential-1"
        backend = answer
        expect(await postSession(action, action === "exchange" ? CODE : undefined)).toEqual({ kind })
        expect(jar).toBe("credential-1")
        expect(backendCalls).toHaveLength(1)
    })

    it("reports a token the bridge lets through but nobody can read, although the cookie was replaced", async () => {
        jar = "credential-1"
        backend = () => issue("synthetic-access", "credential-2")
        expect(await postSession("refresh")).toEqual({ kind: "unreadable" })
        expect(jar).toBe("credential-2")
    })

    it("still owes the logout while the server is busy, and is done once the cookie is gone", async () => {
        const stored = new Map([[PENDING_LOGOUT_KEY, "1"]])
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => stored.get(key) ?? null,
            removeItem: (key: string) => stored.delete(key),
        })
        jar = "credential-1"

        backend = () => conflict("SESSION_BUSY")
        await sendLogout()
        expect(isLogoutPending()).toBe(true)
        expect(jar).toBe("credential-1")

        backend = () => new Response(null, { status: 204 })
        await sendLogout()
        expect(isLogoutPending()).toBe(false)
        expect(jar).toBeUndefined()
        expect(backendCalls.map(({ headers }) => headers.authorization)).toEqual([undefined, undefined])
    })

    it("stops at the bridge without a cookie or from another origin", async () => {
        backend = () => issue(ACCESS, "credential")
        expect(await postSession("refresh")).toEqual({ kind: "denied" })

        pageOrigin = "https://elsewhere.invalid"
        expect(await postSession("exchange", CODE)).toEqual({ kind: "unavailable" })
        expect(await postSession("refresh")).toEqual({ kind: "unavailable" })
        expect(await postSession("logout")).toEqual({ kind: "unavailable" })
        expect(backendCalls).toEqual([])
    })

    it("would notice the former JSON request, which the bridge refuses", async () => {
        backend = () => issue(ACCESS, "credential")
        const response = await fetch("/api/session/exchange", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${CODE}` },
            body: JSON.stringify({ code: CODE }),
        })
        expect(response.status).toBe(400)
        expect(backendCalls).toEqual([])
    })
})
