/**
 * Same-origin bridge to the backend session endpoints. The refresh credential passes through here in Cookie and
 * Set-Cookie headers only, never in a body. Nothing is logged, and every error text is our own.
 */

const PATHS = {
    exchange: "/api/v1/auth/session/exchange",
    refresh: "/api/v1/auth/session/refresh",
    logout: "/api/v1/auth/session/logout",
} as const

type Action = keyof typeof PATHS

const PRODUCTION_ORIGIN = "https://fit-core-frontend.vercel.app"
const LOCAL_ORIGIN = "http://localhost:3000"

/** The browser enforces the __Host- prefix: Secure, Path=/ and no Domain, so no other host can plant or read it. */
const COOKIE = "__Host-fitcore_session"
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60

/** Below the shortest default function limit on Vercel, so a slow backend still gets our own answer. */
const TIMEOUT_MS = 8_000
const MAX_RESPONSE_BYTES = 64 * 1024

/** The one-time code of a new social login. No JWT fits, and an access JWT must never start a 30-day session. */
const LOGIN_PROOF = /^Bearer [A-Za-z0-9_-]{43}$/
const ACCESS_TOKEN = /^[\x21-\x7e]{1,8192}$/
const TIMESTAMP = /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/
/** Cookie octets of RFC 6265, so the value can neither end the cookie nor add an attribute. */
const CREDENTIAL = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]{1,2048}$/

const UNAVAILABLE = "로그인 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요."
const FAILURES = {
    malformed: [400, "Bad Request", "SESSION_MALFORMED_REQUEST", "요청을 확인하지 못했어요. 다시 로그인해 주세요."],
    proof: [401, "Unauthorized", "LOGIN_PROOF_INVALID", "로그인을 확인하지 못했어요. 다시 로그인해 주세요."],
    invalid: [401, "Unauthorized", "SESSION_INVALID", "로그인이 만료됐어요. 다시 로그인해 주세요."],
    origin: [403, "Forbidden", "ORIGIN_NOT_ALLOWED", "허용되지 않은 요청이에요. Fit Core에서 다시 로그인해 주세요."],
    used: [409, "Conflict", "LOGIN_PROOF_USED", "이미 사용한 로그인이에요. 다시 로그인해 주세요."],
    busy: [409, "Conflict", "SESSION_BUSY", "다른 로그인 요청을 처리하고 있어요. 잠시 후 다시 시도해 주세요."],
    unreachable: [502, "Bad Gateway", "SESSION_UNAVAILABLE", UNAVAILABLE],
    unconfigured: [503, "Service Unavailable", "SESSION_UNAVAILABLE", UNAVAILABLE],
    timeout: [504, "Gateway Timeout", "SESSION_UNAVAILABLE", UNAVAILABLE],
} as const

type Failure = keyof typeof FAILURES

class Rejection extends Error {
    constructor(readonly failure: Failure) {
        super(failure)
    }
}

function reply(status: number, body: object | null, setCookie?: string): Response {
    const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" })
    if (body) headers.set("Content-Type", "application/json; charset=utf-8")
    if (setCookie) headers.set("Set-Cookie", setCookie)
    return new Response(body && JSON.stringify(body), { status, headers })
}

/** A failure never touches the cookie. It may belong to a login another tab has just made, and a retry needs it. */
async function handle(work: () => Promise<Response>): Promise<Response> {
    try {
        return await work()
    } catch (failure) {
        const [status, error, code, message] = FAILURES[failure instanceof Rejection ? failure.failure : "unreachable"]
        return reply(status, { status, error, code, message })
    }
}

/** Returns the vetted origin. Host only has to agree with it, and Forwarded headers are never consulted. */
function requireSameOrigin(request: Request): string {
    const origin = request.headers.get("origin")
    const allowed = origin === PRODUCTION_ORIGIN || (process.env.NODE_ENV !== "production" && origin === LOCAL_ORIGIN)
    if (!origin || !allowed) throw new Rejection("origin")
    if (request.headers.get("host") !== new URL(origin).host) throw new Rejection("origin")
    // Missing in older browsers. Where it exists, a page cannot change it.
    const site = request.headers.get("sec-fetch-site")
    if (site !== null && site !== "same-origin") throw new Rejection("origin")
    return origin
}

/** These calls have no body and no query string, so anything there is refused instead of ignored. */
async function requireEmpty(request: Request): Promise<void> {
    if (new URL(request.url).search) throw new Rejection("malformed")
    // The server hands over a stream even when nothing was sent, so only reading it tells.
    const text = await readText(request.body, 0).catch(() => null)
    if (text !== "") throw new Rejection("malformed")
}

async function readText(stream: ReadableStream<Uint8Array> | null, limit: number): Promise<string> {
    if (!stream) return ""
    const reader = stream.getReader()
    const decoder = new TextDecoder("utf-8", { fatal: true })
    let text = ""
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) return text + decoder.decode()
        size += value.byteLength
        if (size > limit) {
            void reader.cancel().catch(() => undefined)
            throw new RangeError("Body is too large")
        }
        text += decoder.decode(value, { stream: true })
    }
}

function parseObject(text: string): Record<string, unknown> {
    try {
        const value: unknown = JSON.parse(text)
        return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
    } catch {
        return {}
    }
}

/** Our cookie as the browser sent it, or undefined when it is missing, malformed or sent twice. */
function readCookie(request: Request): string | undefined {
    const pairs = (request.headers.get("cookie") ?? "")
        .split(";")
        .map((pair) => pair.trim())
        .filter((pair) => pair.startsWith(`${COOKIE}=`))
    return pairs.length === 1 && CREDENTIAL.test(pairs[0].slice(COOKIE.length + 1)) ? pairs[0] : undefined
}

function cookieHeader(value: string, maxAge: number): string {
    return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`
}

/**
 * The credential the backend issued, with its own remaining lifetime. The line is written again instead of copied, so
 * its protection does not depend on what the backend sent, and no other backend cookie reaches this origin.
 */
function issuedCookie(lines: string[]): string {
    const issued = lines.filter((line) => line.startsWith(`${COOKIE}=`))
    const value = issued[0]?.slice(COOKIE.length + 1).split(";")[0].trim() ?? ""
    const seconds = Number(/;\s*max-age=(\d+)\s*(?:;|$)/i.exec(issued[0] ?? "")?.[1])
    if (issued.length !== 1 || !CREDENTIAL.test(value) || !(seconds > 0)) throw new Rejection("unreachable")
    return cookieHeader(value, Math.min(seconds, MAX_AGE_SECONDS))
}

/** The backend the rest of the app uses. Plain http is accepted for this machine only, so nothing crosses a network in clear. */
function backendOrigin(): string {
    const value = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || ""
    if (!URL.canParse(value)) throw new Rejection("unconfigured")
    const url = new URL(value)
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if (url.protocol !== "https:" && !local) throw new Rejection("unconfigured")
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Rejection("unconfigured")
    return url.origin
}

/** Every answer the contract does not name counts as undecided, so the client keeps its login and may try again. */
async function failureFor(action: Action, response: Response): Promise<Failure> {
    if (response.status === 401) return action === "exchange" ? "proof" : "invalid"
    if (response.status === 403) return "origin"
    if (response.status !== 409) return "unreachable"
    const { code } = parseObject(await readText(response.body, MAX_RESPONSE_BYTES).catch(() => ""))
    return action === "exchange" && code === "LOGIN_PROOF_USED" ? "used" : "busy"
}

/** One attempt. Retrying is up to the client, which knows whether the login is still the same. */
async function callBackend(action: Action, origin: string, credentials: { Authorization?: string; Cookie?: string }) {
    const url = `${backendOrigin()}${PATHS[action]}`
    const headers = new Headers({ Accept: "application/json", Origin: origin })
    if (credentials.Authorization) headers.set("Authorization", credentials.Authorization)
    if (credentials.Cookie) headers.set("Cookie", credentials.Cookie)
    try {
        const response = await fetch(url, {
            method: "POST",
            headers,
            cache: "no-store",
            redirect: "manual",
            signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!response.ok) throw new Rejection(await failureFor(action, response))
        return { setCookies: response.headers.getSetCookie(), text: await readText(response.body, MAX_RESPONSE_BYTES) }
    } catch (error) {
        if (error instanceof Rejection) throw error
        throw new Rejection(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unreachable")
    }
}

/** Only the three contract fields reach the page, whatever else the backend sends. */
function startSession({ setCookies, text }: { setCookies: string[]; text: string }): Response {
    const { accessToken, expiresIn, sessionExpiresAt } = parseObject(text)
    const valid =
        typeof accessToken === "string" && ACCESS_TOKEN.test(accessToken) &&
        Number.isSafeInteger(expiresIn) && Number(expiresIn) >= 0 &&
        typeof sessionExpiresAt === "string" && TIMESTAMP.test(sessionExpiresAt)
    if (!valid) throw new Rejection("unreachable")
    return reply(200, { accessToken, expiresIn, sessionExpiresAt }, issuedCookie(setCookies))
}

export function exchangeSession(request: Request): Promise<Response> {
    return handle(async () => {
        const origin = requireSameOrigin(request)
        await requireEmpty(request)
        const Authorization = request.headers.get("authorization")
        if (!Authorization || !LOGIN_PROOF.test(Authorization)) throw new Rejection("proof")
        return startSession(await callBackend("exchange", origin, { Authorization, Cookie: readCookie(request) }))
    })
}

export function refreshSession(request: Request): Promise<Response> {
    return handle(async () => {
        const origin = requireSameOrigin(request)
        await requireEmpty(request)
        const Cookie = readCookie(request)
        if (!Cookie) throw new Rejection("invalid")
        return startSession(await callBackend("refresh", origin, { Cookie }))
    })
}

/** Removes the cookie only when the session has really ended, so an unconfirmed logout can be sent again. */
export function logoutSession(request: Request): Promise<Response> {
    return handle(async () => {
        const origin = requireSameOrigin(request)
        await requireEmpty(request)
        const Cookie = readCookie(request)
        if (Cookie) await callBackend("logout", origin, { Cookie })
        return reply(204, null, cookieHeader("", 0))
    })
}
