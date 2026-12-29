/**
 * How a page gets the token of a test role: only the signed-in owner can ask for one (POST /api/v1/admin/sandbox/enter).
 *
 * This is the one place of a role's page that uses the owner's login, and only for that request. The token lasts 15 minutes
 * at most and is never renewed itself. A new one is asked for instead, while the same owner is signed in, and it counts only
 * for the same test account.
 */
import { ContractError, utcInstant } from "@/app/trainer/contract"
import { SandboxRequestError, sendSandboxRequest } from "@/app/admin/sandbox/_lib/sandboxTransport"
import { accountOf, AUTH_STORAGE_KEY, claimsOf, readSavedLogin } from "@/lib/session/savedLogin"
import { isLogoutPending, postSession, REFRESH_TRIES, TRY_AGAIN_MS, withSessionLock } from "@/lib/session/sessionApi"
import { isTokenExpired, noteServerTime, serverNow } from "@/lib/session/token"
import type { Renewal } from "@/lib/session/renewal"
import {
    checkPersona,
    continuePersona,
    endPersona,
    getPersonaPage,
    offeredWith,
    openPersona,
    readResetMark,
    type PersonaEnd,
    type PersonaEntry,
    type PersonaLogin,
} from "./page"
import { PERSONAS, type Persona } from "./persona"

export const ENTER_PATH = "/api/v1/admin/sandbox/enter"

/**
 * - "signedOut": the owner's login is over or another one. "refused": the server does not let this account do it.
 * - "notReady": the test accounts were not created yet. "busy", "unavailable": nothing is certain, it can be tried again.
 * - "mismatch": the answer is not a login of the role that was asked for. "saving": a write of the open role is on its way.
 * - "blocked": the browser keeps nothing, so the role could not be told apart from the owner on the next page.
 */
export type EnterFailure = "signedOut" | "refused" | "notReady" | "busy" | "unavailable" | "mismatch" | "saving" | "blocked"

export class PersonaEnterError extends Error {
    constructor(readonly reason: EnterFailure) {
        super(`[Persona] ${reason}`)
        this.name = "PersonaEnterError"
    }
}

const fail = (reason: EnterFailure): never => {
    throw new PersonaEnterError(reason)
}

/** The longest a role's token may be used, whatever the answer says. */
const LONGEST_MS = 15 * 60_000

/** Strict, because everything after this is sent with the token. The account comes from the token itself, not only from the answer. */
function readLogin(data: unknown, persona: Persona, ownerToken: string): PersonaLogin {
    const answer = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>
    const { accessToken: token, userId } = answer
    if (answer.persona !== persona || typeof token !== "string" || typeof userId !== "string" || !userId.trim()) return fail("mismatch")
    const claims = claimsOf(token)
    const account = accountOf(token)
    if (claims?.sandbox !== persona || account !== `uid:${userId.trim().toLowerCase()}` || account === accountOf(ownerToken)) return fail("mismatch")
    if (typeof claims.exp !== "number") return fail("mismatch")
    noteServerTime(token)
    const expiresAt = Math.min(Date.parse(utcInstant(answer.expiresAt, "sandbox expiresAt")), claims.exp * 1000, serverNow() + LONGEST_MS)
    return expiresAt > serverNow() ? { persona, userId: userId.trim(), token, expiresAt } : fail("mismatch")
}

function failureOf(cause: unknown): EnterFailure {
    if (cause instanceof ContractError) return "mismatch"
    if (!(cause instanceof SandboxRequestError) || !cause.response) return "unavailable"
    const { status, data } = cause.response
    if (data.code === "SANDBOX_NOT_READY") return "notReady"
    if (status === 401) return "signedOut"
    if (status === 409 || status === 429) return "busy"
    return status >= 500 ? "unavailable" : "refused"
}

/** One request as the owner. Without a role in it, so the transport adds no sandbox header. */
async function askFor(persona: Persona, token: string): Promise<PersonaLogin> {
    try {
        return readLogin(await sendSandboxRequest({ method: "POST", path: ENTER_PATH, token, persona: null, body: { persona } }), persona, token)
    } catch (cause) {
        if (cause instanceof PersonaEnterError) throw cause
        return fail(failureOf(cause))
    }
}

/* ---------- the owner's login, seen from outside ---------- */

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function savedOwner(owner: string) {
    const { token, renewable } = readSavedLogin()
    return token && accountOf(token) === owner && !isLogoutPending() ? { token, renewable } : fail("signedOut")
}

/** Changes nothing but the token of the saved login, and only while that is still `stale`. */
function saveOwner(stale: string, token: string, renewable: boolean): void {
    try {
        const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "null")
        if (saved?.state?.token !== stale) return
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ ...saved, state: { ...saved.state, token, renewable } }))
    } catch {
        // storage blocked: the owner's own pages renew for themselves
    }
}

/** The renewal of lib/session/renewal without its store, which holds the role here. Same lock, same tries. */
async function renewOwner(owner: string, stale: string): Promise<void> {
    for (let tried = 1; tried <= REFRESH_TRIES; tried++) {
        if (savedOwner(owner).token !== stale) return
        const answer = await postSession("refresh")
        // Another tab was faster, or signed out in the meantime. Then this answer counts for nothing.
        if (savedOwner(owner).token !== stale) return
        if (answer.kind === "denied") return saveOwner(stale, stale, false)
        if (answer.kind === "token") {
            // The cookie is somebody else's. The owner's own pages sort that out.
            if (accountOf(answer.token) !== owner) fail("signedOut")
            noteServerTime(answer.token)
            return saveOwner(stale, answer.token, true)
        }
        if (tried < REFRESH_TRIES) await pause(TRY_AGAIN_MS)
    }
}

/** The token of the signed-in owner, renewed first when it was `refused` or would cut the role's short: that never outlives it. */
async function ownerToken(owner: string, refused: string | null = null): Promise<string> {
    const { token, renewable } = savedOwner(owner)
    if (renewable && (token === refused || isTokenExpired(token, LONGEST_MS))) {
        await withSessionLock(
            () => renewOwner(owner, token),
            async () => {},
        )
    }
    const now = savedOwner(owner)
    if (now.token !== refused && !isTokenExpired(now.token)) return now.token
    return fail(now.renewable ? "unavailable" : "signedOut")
}

/** As the owner. A login the server refused is renewed once, as every request of the owner's own pages does it. */
async function askAsOwner(persona: Persona, owner: string): Promise<PersonaLogin> {
    const token = await ownerToken(owner)
    const login = await askFor(persona, token).catch(async (cause: unknown) => {
        if (!(cause instanceof PersonaEnterError) || cause.reason !== "signedOut") throw cause
        return askFor(persona, await ownerToken(owner, token))
    })
    // Whoever is signed in by now did not ask for this role.
    savedOwner(owner)
    return login
}

/* ---------- opening and renewing a role ---------- */

const isSaving = () => {
    const page = getPersonaPage()
    return page.mode === "active" && page.writes > 0
}

/**
 * Asks for `persona` and loads its first screen, from the owner's start page or from another role. Rejects with a
 * PersonaEnterError, and then this page goes on as it was.
 *
 * `available`: the roles the server has, as the owner's start page was told. The page of a role goes by its own record.
 */
export async function enterPersona(persona: Persona, available: readonly Persona[] = PERSONAS): Promise<void> {
    const page = getPersonaPage()
    if (page.mode === "ended") return fail("signedOut")
    if (isSaving()) return fail("saving")
    const offered = page.mode === "active" ? offeredWith(page.entry) : available
    if (!offered.includes(persona)) return fail("notReady")
    const owner = page.mode === "active" ? page.entry.owner : accountOf(readSavedLogin().token)
    if (!owner) return fail("signedOut")
    const resetMark = readResetMark()
    const login = await askAsOwner(persona, owner)
    if (isSaving()) return fail("saving")
    // Closed or reset while the answer was on its way.
    if (getPersonaPage().mode !== page.mode || readResetMark() !== resetMark) return fail("busy")
    try {
        openPersona(login, owner, resetMark, offered)
    } catch {
        fail("blocked")
    }
}

const ENDS: Partial<Record<EnterFailure, PersonaEnd>> = { signedOut: "owner", refused: "refused", notReady: "reset", mismatch: "identity" }

/** Long enough for the request, and the checks before a paid one, to arrive with a valid token. */
const REQUEST_MARGIN_MS = 60_000

const isEnding = ({ expiresAt }: PersonaEntry) => expiresAt - serverNow() <= REQUEST_MARGIN_MS

let running: Promise<Renewal> | null = null

/**
 * A new token for the open role in place of `stale`. All calls share one request. Without a certain answer the role stays
 * as it is; anything else that is not the same account ends it.
 *
 * `refused`: the server turned `stale` down. When its time was not up, the test data was reset or the owner's session ended,
 * maybe on another device. A new token would go on with drafts and lists from before that, so the role ends instead.
 */
export async function renewPersona(stale: string, { refused = false } = {}): Promise<Renewal> {
    const entry = checkPersona()
    if (!entry) return "changed"
    if (entry.token !== stale) return "renewed"
    if (refused && !isEnding(entry)) {
        endPersona("refused")
        return "changed"
    }
    running ??= renew(entry).finally(() => {
        running = null
    })
    return running
}

async function renew(entry: PersonaEntry): Promise<Renewal> {
    try {
        const login = await askAsOwner(entry.persona, entry.owner)
        if (checkPersona()?.id !== entry.id) return "changed"
        if (login.userId.toLowerCase() !== entry.userId.toLowerCase()) return fail("mismatch")
        continuePersona(entry, login)
        return "renewed"
    } catch (cause) {
        const reason = cause instanceof PersonaEnterError ? ENDS[cause.reason] : undefined
        if (!reason) return "unavailable"
        endPersona(reason)
        return "changed"
    }
}

/** The token for the next request of this page, or null when it must not be sent. */
export async function personaTokenForRequest(): Promise<string | null> {
    const entry = checkPersona()
    if (!entry) return null
    if (!isEnding(entry)) return entry.token
    await renewPersona(entry.token)
    const current = checkPersona()
    return current && current.expiresAt > serverNow() ? current.token : null
}
