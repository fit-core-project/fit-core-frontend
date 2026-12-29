/**
 * /api/v1/invitations client for the people who issue (CONTRACT29 invite.md, V39). Opening and claiming a link is not here.
 *
 * A code comes in the answer that creates it, and again only for the reusable application QR. It is kept in component
 * state only: nothing here logs, caches or writes to storage, and a code is never part of a request.
 */
import { ContractError, utcInstant } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import AxiosController from "@/lib/axios/AxiosController"
import { isPersonaPage } from "@/lib/persona/page"
import { httpStatusOf } from "@/utils/activeWorkout"
import { isDemoMode } from "@/utils/demoMode"
import { errorCodeOf } from "../errors"

const BASE = "/api/v1/invitations"
const STATUSES = ["ACTIVE", "CLAIMED", "COMPLETED", "REVOKED", "EXPIRED"] as const
/** 256 random bits, case-sensitive. */
const CODE = /^[A-Za-z0-9_-]{43}$/

/** One-use links: a trainer invites members, the owner invites trainers. */
export type InvitationKind = "MEMBER" | "TRAINER"
export type InvitationStatus = (typeof STATUSES)[number]

export interface Invitation {
    invitationId: string
    kind: InvitationKind
    status: InvitationStatus
    createdAt: string
    expiresAt: string
}

/** `url` holds the raw code. Keep it in component state only. */
export interface IssuedInvitation {
    invitationId: string
    url: string
    expiresAt: string
}

/** The trainer's reusable QR. Whoever scans it only applies: the trainer still approves. */
export interface ApplicationQrLink {
    invitationId: string
    url: string
    createdAt: string
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Record<string, unknown>
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(field)
    return value
}

/**
 * The link as the server built it, once it is certain that the code sits behind "#" and nowhere else: what is before it
 * goes to servers, their logs and the Referer.
 */
export function inviteUrl(url: unknown, code: unknown): string {
    if (typeof code !== "string" || !CODE.test(code)) throw new ContractError("code")
    let parsed: URL
    try {
        parsed = new URL(text(url, "url"))
    } catch {
        // Without the cause: its message has the whole link.
        throw new ContractError("url")
    }
    const { protocol, pathname, search, hash, username, password } = parsed
    const web = protocol === "https:" || protocol === "http:"
    if (!web || pathname !== "/invite" || search || username || password || hash !== `#code=${code}`) throw new ContractError("url")
    return parsed.href
}

export function parseInvitations(data: unknown, kind: InvitationKind): Invitation[] {
    if (!Array.isArray(data)) throw new ContractError("invitations")
    return data.flatMap((item): Invitation[] => {
        const d = record(item, "invitations[]")
        if (d.kind !== kind) return []
        const status = STATUSES.find((known) => known === d.status)
        if (!status) throw new ContractError("status")
        return [
            {
                invitationId: text(d.invitationId, "invitationId"),
                kind,
                status,
                createdAt: utcInstant(d.createdAt, "createdAt"),
                expiresAt: utcInstant(d.expiresAt, "expiresAt"),
            },
        ]
    })
}

export function parseIssued(data: unknown, kind: InvitationKind): IssuedInvitation {
    const d = record(data, "invitation")
    // A link that makes somebody a trainer must never be handed to a member.
    if (d.kind !== kind) throw new ContractError("kind")
    return { invitationId: text(d.invitationId, "invitationId"), url: inviteUrl(d.url, d.code), expiresAt: utcInstant(d.expiresAt, "expiresAt") }
}

export function parseApplicationQr(data: unknown): ApplicationQrLink {
    const d = record(data, "applicationQr")
    return { invitationId: text(d.invitationId, "invitationId"), url: inviteUrl(d.url, d.code), createdAt: utcInstant(d.createdAt, "createdAt") }
}

/**
 * Real people only. The sandbox is kept out of this path on purpose, so a test role must not even ask: its 403 would look
 * like a lost role.
 */
export const canInvite = (): boolean => !isPersonaPage() && !isDemoMode()

async function run<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    if (!canInvite()) throw new Error("invitations unavailable")
    return runForAccount(accountId, request)
}

const invitationsApi = {
    list: (accountId: string, kind: InvitationKind): Promise<Invitation[]> =>
        run(accountId, async () => parseInvitations(await AxiosController.get<unknown>(BASE), kind)),

    issue: (accountId: string, kind: InvitationKind): Promise<IssuedInvitation> =>
        run(accountId, async () => parseIssued(await AxiosController.post<unknown>(BASE, { kind }), kind)),

    revoke: (accountId: string, invitationId: string): Promise<void> =>
        run(accountId, async () => {
            await AxiosController.delete(`${BASE}/${encodeURIComponent(invitationId)}`)
        }),

    /** null: there is none yet. */
    getQr: (accountId: string): Promise<ApplicationQrLink | null> =>
        run(accountId, async () => {
            try {
                return parseApplicationQr(await AxiosController.get<unknown>(`${BASE}/application-qr`))
            } catch (cause) {
                // The status alone is the same for a server without this path.
                if (httpStatusOf(cause) === 404 && errorCodeOf(cause) === "INVITATION_NOT_FOUND") return null
                throw cause
            }
        }),

    /** Always a new one. The QR from before stops working for good. */
    renewQr: (accountId: string): Promise<ApplicationQrLink> =>
        run(accountId, async () => parseApplicationQr(await AxiosController.post<unknown>(`${BASE}/application-qr`))),

    removeQr: (accountId: string): Promise<void> =>
        run(accountId, async () => {
            await AxiosController.delete(`${BASE}/application-qr`)
        }),
}

export default invitationsApi
