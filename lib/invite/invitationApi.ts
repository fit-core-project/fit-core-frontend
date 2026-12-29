/**
 * The receiving side of /api/v1/invitations (invite.md). Issuing links and QR codes belongs to the trainer screens.
 * A code only ever travels in a request body, and only the kind of a failure leaves this module: an axios error carries the
 * code in its config.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { NEUTRAL_ALIAS, utcInstant } from "@/app/trainer/contract"
import { runForAccount, SessionChangedError } from "@/app/trainer/session"
import { callPublic, PublicApiError } from "@/lib/auth/publicApi"
import { httpStatusOf } from "@/utils/activeWorkout"
import type { InviteKind } from "./inviteCode"

const BASE = "/api/v1/invitations"

/** What the server can say about a code. A delegation token is not known there. */
export type InvitationKind = Exclude<InviteKind, "DELEGATION">
const KINDS: readonly InvitationKind[] = ["TRAINER", "MEMBER", "APPLICATION"]
const RESULTS = ["TRAINER_GRANTED", "MEMBER_LINKED", "APPLICATION_PENDING"] as const

export interface InvitePreview {
    kind: InvitationKind
    inviterName: string
    /** Null for an application QR, which works until the trainer replaces it. */
    expiresAt: string | null
}

/** Claimed by signing up, and still waiting for the member's consent. */
export interface PendingInvite {
    invitationId: string
    kind: Exclude<InvitationKind, "TRAINER">
    inviterName: string
    expiresAt: string | null
}

export interface ClaimResult {
    result: (typeof RESULTS)[number]
    partnerAlias: string | null
}

/**
 * - "invalid": unknown, expired, revoked or used. The server never says which.
 * - "consent": the trainer service notice has to be accepted first. "consentChanged": another version is in force now.
 * - "full": no free seat, "hasTrainer": connected to another one. Neither uses the invitation up.
 * - "signIn": this server previews only for a signed-in member. "unsupported": it has no invitations at all.
 * - "unknown": no answer. The request may have been carried out.
 */
export type InviteFailure =
    | "invalid"
    | "consent"
    | "consentChanged"
    | "full"
    | "hasTrainer"
    | "conflict"
    | "forbidden"
    | "limited"
    | "signIn"
    | "session"
    | "unsupported"
    | "unknown"

const BY_CODE: Record<string, InviteFailure> = {
    INVITATION_INVALID: "invalid",
    INVITATION_NOT_FOUND: "invalid",
    INVITATION_ALREADY_USED: "invalid",
    TRAINER_SERVICE_CONSENT_REQUIRED: "consent",
    HTTP_409: "consentChanged",
    TRAINER_CAPACITY_FULL: "full",
    TRAINER_CAPACITY_NOT_SET: "full",
    TRAINER_MEMBER_HAS_TRAINER: "hasTrainer",
    INVITATION_RATE_LIMIT: "limited",
}

export interface InviteProblem {
    kind: InviteFailure
    retryAfterSec: number | null
}

export function inviteProblem(error: unknown): InviteProblem {
    if (error instanceof SessionChangedError) return { kind: "session", retryAfterSec: null }
    if (error instanceof PublicApiError) return { kind: kindOf(error.status, error.code), retryAfterSec: error.retryAfterSec }
    const answer = (error as { response?: { data?: { code?: unknown } | null; headers?: Record<string, unknown> } } | null)?.response
    const wait = Number(answer?.headers?.["retry-after"])
    return { kind: kindOf(httpStatusOf(error) ?? 0, answer?.data?.code), retryAfterSec: Number.isInteger(wait) && wait > 0 ? wait : null }
}

function kindOf(status: number, code: unknown): InviteFailure {
    if (typeof code === "string" && Object.hasOwn(BY_CODE, code)) return BY_CODE[code]
    if (status === 429) return "limited"
    if (status === 401) return "signIn"
    if (status === 403) return "forbidden"
    if (status === 409) return "conflict"
    // The code has the right shape, or it would not have been sent.
    if (status === 400) return "invalid"
    // Without the server's own code this is a path that does not exist: the trainer features are switched off.
    return [404, 405, 501].includes(status) ? "unsupported" : "unknown"
}

class UnexpectedAnswer extends Error {
    constructor(field: string) {
        super(`[Invitation] unexpected ${field}`)
        this.name = "UnexpectedAnswer"
    }
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new UnexpectedAnswer(field)
    return value as Record<string, unknown>
}

const name = (value: unknown): string => (typeof value === "string" && value.trim()) || NEUTRAL_ALIAS
const instant = (value: unknown): string | null => (value === null || value === undefined ? null : utcInstant(value, "expiresAt"))

export function parsePreview(data: unknown): InvitePreview {
    const { kind, inviterName, expiresAt } = record(data, "preview")
    const known = KINDS.find((item) => item === kind)
    if (!known) throw new UnexpectedAnswer("kind")
    return { kind: known, inviterName: name(inviterName), expiresAt: instant(expiresAt) }
}

export function parsePending(data: unknown): PendingInvite[] {
    if (!Array.isArray(data)) throw new UnexpectedAnswer("pending")
    return data.map((item) => {
        const { invitationId, kind, inviterName, expiresAt } = record(item, "pending")
        if (typeof invitationId !== "string" || !/^[0-9a-f-]{36}$/i.test(invitationId)) throw new UnexpectedAnswer("invitationId")
        // The first version of the server listed only the invitations of members and did not name the kind.
        if (kind !== undefined && kind !== "MEMBER" && kind !== "APPLICATION") throw new UnexpectedAnswer("kind")
        return { invitationId, kind: kind ?? "MEMBER", inviterName: name(inviterName), expiresAt: instant(expiresAt) }
    })
}

export function parseClaim(data: unknown): ClaimResult {
    const { result, membership } = record(data, "claim")
    const known = RESULTS.find((item) => item === result)
    if (!known) throw new UnexpectedAnswer("result")
    // Only the name is shown. The connection itself is read again by the screens that work with it.
    return { result: known, partnerAlias: membership ? name(record(membership, "membership").partnerAlias) : null }
}

/** Sent only when the member has just accepted the notice of that version. */
const consent = (version: string | null) => (version === null ? {} : { serviceConsentVersion: version })

export const invitationApi = {
    /** Does not use the code up. Signed in, the login goes with it, for a server that does not preview for everyone. */
    preview: async (code: string, accountId: string | null): Promise<InvitePreview> =>
        parsePreview(
            accountId === null
                ? await callPublic("POST", `${BASE}/preview`, { code })
                : await runForAccount(accountId, () => AxiosController.post<unknown>(`${BASE}/preview`, { code })),
        ),

    pending: (accountId: string): Promise<PendingInvite[]> =>
        runForAccount(accountId, async () => parsePending(await AxiosController.get<unknown>(`${BASE}/pending`))),

    claim: (accountId: string, code: string, consentVersion: string | null): Promise<ClaimResult> =>
        runForAccount(accountId, async () =>
            parseClaim(await AxiosController.post<unknown>(`${BASE}/claim`, { code, ...consent(consentVersion) })),
        ),

    accept: (accountId: string, invitationId: string, consentVersion: string | null): Promise<ClaimResult> =>
        runForAccount(accountId, async () =>
            parseClaim(await AxiosController.post<unknown>(`${BASE}/${encodeURIComponent(invitationId)}/accept`, consent(consentVersion))),
        ),
}
