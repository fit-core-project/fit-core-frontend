/**
 * /api/v1/auth/email/** (auth.md). The public calls end in a one-time login code, which goes the same way as the one of a
 * social login (see handoff.ts): this module never sees a session.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { runForAccount, SessionChangedError } from "@/app/trainer/session"
import { isLoginCode } from "@/lib/session/sessionApi"
import { httpStatusOf } from "@/utils/activeWorkout"
import { callPublic, PublicApiError } from "./publicApi"

const BASE = "/api/v1/auth/email"

export type SocialProvider = "kakao" | "naver" | "google"

/** An email with a code is on its way, if the address can get one. The server never says whether it can. */
export interface EmailChallenge {
    challengeId: string
    /** Milliseconds, on this device's clock. */
    expiresAt: number
    resendAt: number
}

/**
 * - "unsupported": this server has no email accounts. "unavailable": it has, but not right now.
 * - "busy": nothing changed, the same request can be sent again. "unknown": no answer, it may have been carried out.
 */
export type EmailAuthFailure =
    | "email"
    | "password"
    | "code"
    | "login"
    | "invitationRequired"
    | "invitationInvalid"
    | "invitationUnavailable"
    | "registered"
    | "linked"
    | "reverse"
    | "conflict"
    | "changed"
    | "reauth"
    | "unlinkForbidden"
    | "busy"
    | "limited"
    | "unavailable"
    | "unsupported"
    | "session"
    | "rejected"
    | "unknown"

const BY_CODE: Record<string, EmailAuthFailure> = {
    EMAIL_INVALID: "email",
    PASSWORD_INVALID: "password",
    CODE_INVALID: "code",
    EMAIL_LOGIN_FAILED: "login",
    INVITATION_REQUIRED: "invitationRequired",
    INVITATION_INVALID: "invitationInvalid",
    INVITATION_UNAVAILABLE: "invitationUnavailable",
    EMAIL_ALREADY_REGISTERED: "registered",
    EMAIL_ALREADY_LINKED: "linked",
    REVERSE_REQUIRED: "reverse",
    LINK_CONFLICT: "conflict",
    INVALID_STATE: "changed",
    REAUTH_REQUIRED: "reauth",
    UNLINK_FORBIDDEN: "unlinkForbidden",
    AUTH_BUSY: "busy",
    RATE_LIMITED: "limited",
    EMAIL_UNAVAILABLE: "unavailable",
}

export interface EmailAuthProblem {
    kind: EmailAuthFailure
    retryAfterSec: number | null
}

/** Reads both kinds of error. Only this leaves the module: an axios error carries the password in its config. */
export function emailProblem(error: unknown): EmailAuthProblem {
    if (error instanceof SessionChangedError) return { kind: "session", retryAfterSec: null }
    const answer = error instanceof PublicApiError ? null : (error as { response?: { data?: { code?: unknown } | null; headers?: Record<string, unknown> } } | null)?.response
    const status = error instanceof PublicApiError ? error.status : (httpStatusOf(error) ?? 0)
    const code = error instanceof PublicApiError ? error.code : answer?.data?.code
    const wait = error instanceof PublicApiError ? error.retryAfterSec : Number(answer?.headers?.["retry-after"])
    return { kind: kindOf(status, code), retryAfterSec: wait && Number.isInteger(wait) && wait > 0 ? wait : null }
}

function kindOf(status: number, code: unknown): EmailAuthFailure {
    if (typeof code === "string" && Object.hasOwn(BY_CODE, code)) return BY_CODE[code]
    if (status === 429) return "limited"
    // A server from before email accounts does not know the path, and an unlisted path answers 401 or 403 there.
    if ([404, 405, 501].includes(status)) return "unsupported"
    if (status === 401) return "session"
    if (status === 503) return "unavailable"
    return status >= 400 && status < 500 && status !== 408 ? "rejected" : "unknown"
}

/** A public call has no session that could have ended: without a known code a 401 or 403 is a closed path. */
export function publicProblem(error: unknown): EmailAuthProblem {
    const problem = emailProblem(error)
    const closed = error instanceof PublicApiError && error.code === null && [401, 403].includes(error.status)
    return closed || problem.kind === "session" ? { ...problem, kind: "unsupported" } : problem
}

class UnexpectedAnswer extends Error {
    constructor(field: string) {
        super(`[EmailAuth] unexpected ${field}`)
        this.name = "UnexpectedAnswer"
    }
}

const fields = (data: unknown) => (data ?? {}) as Record<string, unknown>
const seconds = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(value, 3600) : fallback

export function parseChallenge(data: unknown, now = Date.now()): EmailChallenge {
    const { challengeId, expiresIn, resendAfter } = fields(data)
    if (typeof challengeId !== "string" || !/^[0-9a-f]{32}$/.test(challengeId)) throw new UnexpectedAnswer("challenge")
    return { challengeId, expiresAt: now + seconds(expiresIn, 600) * 1000, resendAt: now + seconds(resendAfter, 60) * 1000 }
}

export function parseLoginCode(data: unknown): string {
    const { loginCode } = fields(data)
    if (typeof loginCode !== "string" || !isLoginCode(loginCode)) throw new UnexpectedAnswer("loginCode")
    return loginCode
}

/** The contract names no format, so this only refuses what cannot be a one-time ticket. The value stays out of the error. */
export function parseSignupTicket(data: unknown): string {
    const { ticket } = fields(data)
    if (typeof ticket !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(ticket)) throw new UnexpectedAnswer("ticket")
    return ticket
}

/** The code from the email, without what a person or a mail app puts around it. */
export const normalizeEmailCode = (value: string): string => value.replace(/[\s\u200B-\u200D\u2060\uFEFF-]/g, "").toUpperCase()

export interface EmailProof {
    challengeId: string
    code: string
    password: string
}

const proof = ({ challengeId, code, password }: EmailProof) => ({ challengeId, code: normalizeEmailCode(code), password })

export const emailAuthApi = {
    /** False when mail is off. Rejects when the server cannot say. */
    available: async (): Promise<boolean> => fields(await callPublic("GET", `${BASE}/status`)).available === true,

    startSignup: async (email: string): Promise<EmailChallenge> => parseChallenge(await callPublic("POST", `${BASE}/signup/start`, { email })),

    completeSignup: async (input: EmailProof & { invitationCode: string; name: string }): Promise<string> =>
        parseLoginCode(
            await callPublic("POST", `${BASE}/signup/complete`, {
                ...proof(input),
                invitationCode: input.invitationCode,
                ...(input.name.trim() ? { name: input.name.trim() } : {}),
            }),
        ),

    login: async (email: string, password: string): Promise<string> => parseLoginCode(await callPublic("POST", `${BASE}/login`, { email, password })),

    forgotPassword: async (email: string): Promise<EmailChallenge> =>
        parseChallenge(await callPublic("POST", `${BASE}/password/forgot`, { email })),

    resetPassword: async (input: EmailProof): Promise<void> => {
        await callPublic("POST", `${BASE}/password/reset`, proof(input))
    },

    /** The invitation code stays on the server from here on. The ticket goes to `SOCIAL_SIGNUP_OPEN` in a form. */
    startSocialSignup: async (provider: SocialProvider, invitationCode: string): Promise<string> =>
        parseSignupTicket(await callPublic("POST", `${BASE}/social-signup/${provider}/start`, { invitationCode })),
}

export const SOCIAL_SIGNUP_OPEN = `${BASE}/social-signup/open`

/** Any other answer, a 200 page from a proxy included, does not prove that it was done. */
const ONLY_204 = { validateStatus: (status: number) => status === 204 }

export function parseEmailLink(data: unknown): string | null {
    const { email } = fields(data)
    if (email === null) return null
    if (typeof email !== "string" || !email.includes("@")) throw new UnexpectedAnswer("email")
    return email
}

/** The email login of the signed-in account. The server wants a login from the last 5 minutes for every change. */
export const emailLinkApi = {
    get: (accountId: string, signal?: AbortSignal): Promise<string | null> =>
        runForAccount(accountId, async () => parseEmailLink(await AxiosController.get<unknown>(`${BASE}/link`, { signal }))),

    start: (accountId: string, email: string): Promise<EmailChallenge> =>
        runForAccount(accountId, async () => parseChallenge(await AxiosController.post<unknown>(`${BASE}/link/start`, { email }))),

    confirm: (accountId: string, input: EmailProof): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.post<unknown>(`${BASE}/link/confirm`, proof(input), ONLY_204)
        }),

    remove: (accountId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete<unknown>(`${BASE}/link`, ONLY_204)
        }),
}
