/**
 * /api/trainer/members/** client (V20 contract). A participation code travels only in a POST body and in the
 * one response that creates it. Nothing here logs, caches or writes to storage.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError, NEUTRAL_ALIAS, utcInstant } from "../contract"
import { runForAccount } from "../session"

const BASE = "/api/trainer/members"
/** PAUSED is out of the capacity and comes without its link: /api/trainer/relationships is what knows a paused link. */
const STATUSES = ["PENDING", "ACTIVE", "PAUSED", "REJECTED", "CANCELED", "RELEASED"] as const

export type MembershipStatus = (typeof STATUSES)[number]

export interface Membership {
    applicationId: string
    status: MembershipStatus
    partnerAlias: string
    /** Set only while ACTIVE: a link that has ended is of no use to the screen. */
    linkId: string | null
    createdAt: string
}

export interface Capacity {
    /** null: the administrator has not set one yet, so nobody can be approved. */
    maxMembers: number | null
    activeCount: number
    remaining: number
}

/** The only response with the raw code. Keep it in component state only. */
export interface ParticipationCode {
    code: string
    expiresAt: string
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Record<string, unknown>
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(field)
    return value
}

function count(value: unknown, min: number, field: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min) throw new ContractError(field)
    return value
}

export function parseMembership(data: unknown): Membership {
    const d = record(data, "membership")
    const status = STATUSES.find((item) => item === d.status)
    if (!status) throw new ContractError("status")
    return {
        applicationId: text(d.applicationId, "applicationId"),
        status,
        partnerAlias: (typeof d.partnerAlias === "string" && d.partnerAlias.trim()) || NEUTRAL_ALIAS,
        linkId: status === "ACTIVE" ? text(d.linkId, "linkId") : null,
        createdAt: utcInstant(d.createdAt, "createdAt"),
    }
}

export function parseMemberships(data: unknown): Membership[] {
    if (!Array.isArray(data)) throw new ContractError("memberships")
    return data.map(parseMembership)
}

export function parseCapacity(data: unknown): Capacity {
    const d = record(data, "capacity")
    return {
        maxMembers: d.maxMembers === null ? null : count(d.maxMembers, 1, "maxMembers"),
        activeCount: count(d.activeCount, 0, "activeCount"),
        remaining: count(d.remaining, 0, "remaining"),
    }
}

export function parseParticipationCode(data: unknown): ParticipationCode {
    const d = record(data, "participationCode")
    return { code: text(d.code, "code"), expiresAt: utcInstant(d.expiresAt, "expiresAt") }
}

const decide = (decision: "approve" | "reject") => (accountId: string, applicationId: string): Promise<Membership> =>
    runForAccount(accountId, async () => {
        const updated = parseMembership(await AxiosController.post<unknown>(`${BASE}/${encodeURIComponent(applicationId)}/${decision}`))
        // An answer about someone else must never be shown as this member's approval.
        if (updated.applicationId !== applicationId) throw new ContractError("applicationId")
        return updated
    })

const membersApi = {
    // Member
    listApplications: (accountId: string): Promise<Membership[]> =>
        runForAccount(accountId, async () => parseMemberships(await AxiosController.get<unknown>(`${BASE}/applications`))),

    apply: (accountId: string, code: string): Promise<Membership> =>
        runForAccount(accountId, async () => parseMembership(await AxiosController.post<unknown>(`${BASE}/applications`, { code }))),

    cancelApplication: (accountId: string, applicationId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(`${BASE}/applications/${encodeURIComponent(applicationId)}`)
        }),

    // Trainer
    listMembers: (accountId: string): Promise<Membership[]> =>
        runForAccount(accountId, async () => parseMemberships(await AxiosController.get<unknown>(BASE))),

    getCapacity: (accountId: string): Promise<Capacity> =>
        runForAccount(accountId, async () => parseCapacity(await AxiosController.get<unknown>(`${BASE}/capacity`))),

    issueCode: (accountId: string): Promise<ParticipationCode> =>
        runForAccount(accountId, async () => parseParticipationCode(await AxiosController.post<unknown>(`${BASE}/code`))),

    revokeCode: (accountId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(`${BASE}/code`)
        }),

    approve: decide("approve"),
    reject: decide("reject"),
}

export default membersApi
