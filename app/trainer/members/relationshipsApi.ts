/**
 * /api/trainer/relationships client (CONTRACT29 active.md, V38): one trainer per member, pause, resume, end, transfer.
 * `linkId` is the id that sharing, coaching and PT use as well. What may be pressed now comes from `actions` and is never
 * derived from the status.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError, utcInstant } from "../contract"
import { runForAccount } from "../session"

const BASE = "/api/trainer/relationships"
const STATUSES = ["ACTIVE", "PAUSED", "ENDED"] as const
const ACTIONS = ["PAUSE", "RESUME", "END"] as const
const TRANSFER_STATUSES = ["APPROVAL_REQUIRED", "APPROVED"] as const

export type RelationshipAction = (typeof ACTIONS)[number]

export interface Relationship {
    linkId: string
    status: (typeof STATUSES)[number]
    partnerAlias: string
    startedAt: string
    pausedAt: string | null
    /** Only for a member who still has several trainers from before the one-trainer rule. */
    duplicate: boolean
    actions: RelationshipAction[]
}

/** A waiting application to a new trainer, while another one is still connected. */
export interface Transfer {
    applicationId: string
    partnerAlias: string
    /** Null when the member has several trainers: the extra ones have to end first. */
    from: { linkId: string; alias: string } | null
    status: (typeof TRANSFER_STATUSES)[number]
}

export interface RelationshipList {
    relationships: Relationship[]
    transfers: Transfer[]
    /** Sent back on resume. Null for a trainer, who cannot resume. */
    resumeNoticeVersion: string | null
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Record<string, unknown>
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(field)
    return value
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    const match = allowed.find((item) => item === value)
    if (match === undefined) throw new ContractError(field)
    return match
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new ContractError(field)
    return value
}

export function parseRelationship(data: unknown, linkId?: string): Relationship {
    const d = record(data, "relationship")
    // An answer about somebody else must never be shown as this member's.
    if (linkId !== undefined && d.linkId !== linkId) throw new ContractError("linkId")
    const actions = list(d.actions, "actions")
    return {
        linkId: text(d.linkId, "linkId"),
        status: oneOf(d.status, STATUSES, "status"),
        partnerAlias: text(d.partnerAlias, "partnerAlias"),
        startedAt: utcInstant(d.startedAt, "startedAt"),
        pausedAt: d.pausedAt === null || d.pausedAt === undefined ? null : utcInstant(d.pausedAt, "pausedAt"),
        duplicate: d.duplicate === true,
        // An action this build does not know has no button.
        actions: ACTIONS.filter((action) => actions.includes(action)),
    }
}

export function parseTransfer(data: unknown): Transfer {
    const d = record(data, "transfer")
    return {
        applicationId: text(d.applicationId, "applicationId"),
        partnerAlias: text(d.partnerAlias, "partnerAlias"),
        from: d.fromLinkId === null ? null : { linkId: text(d.fromLinkId, "fromLinkId"), alias: text(d.fromAlias, "fromAlias") },
        status: oneOf(d.status, TRANSFER_STATUSES, "status"),
    }
}

export function parseRelationships(data: unknown): RelationshipList {
    const d = record(data, "relationships")
    return {
        relationships: list(d.relationships, "relationships").map((item) => parseRelationship(item)),
        transfers: list(d.transfers, "transfers").map(parseTransfer),
        resumeNoticeVersion: d.resumeNoticeVersion === null ? null : text(d.resumeNoticeVersion, "resumeNoticeVersion"),
    }
}

const change =
    (action: "pause" | "end") =>
    (accountId: string, linkId: string): Promise<Relationship> =>
        runForAccount(accountId, async () =>
            parseRelationship(await AxiosController.post<unknown>(`${BASE}/${encodeURIComponent(linkId)}/${action}`), linkId),
        )

const relationshipsApi = {
    list: (accountId: string): Promise<RelationshipList> =>
        runForAccount(accountId, async () => parseRelationships(await AxiosController.get<unknown>(BASE))),

    pause: change("pause"),
    end: change("end"),

    /** The member only, after they read the notice of `noticeVersion`. */
    resume: (accountId: string, linkId: string, noticeVersion: string): Promise<Relationship> =>
        runForAccount(accountId, async () =>
            parseRelationship(
                await AxiosController.post<unknown>(`${BASE}/${encodeURIComponent(linkId)}/resume`, { confirmed: true, noticeVersion }),
                linkId,
            ),
        ),

    /** The member only: the connection `fromLinkId` ends in the moment the new trainer approves, and not before. */
    allowTransfer: (accountId: string, applicationId: string, fromLinkId: string): Promise<Transfer> =>
        runForAccount(accountId, async () =>
            parseTransfer(await AxiosController.post<unknown>(`${BASE}/transfers`, { applicationId, fromLinkId, confirmed: true })),
        ),

    cancelTransfer: (accountId: string, applicationId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(`${BASE}/transfers/${encodeURIComponent(applicationId)}`)
        }),
}

export default relationshipsApi
