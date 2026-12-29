import type { PageResult } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { GRANT_TYPES, type GrantType } from "@/lib/api/staff/delegationAccessApi"
import {
    createStaffCall,
    malformed,
    orClosed,
    readCount,
    readFlag,
    readId,
    readInstant,
    readList,
    readMaskedEmail,
    readNoContent,
    readOneOf,
    readOptionalId,
    readRecord,
    readText,
    type StaffApiOptions,
} from "@/lib/api/staff/staffHttp"

/**
 * Role contract (role.md), section 1: who the owner has let in. The server refuses everybody else with 403, delegates and
 * older ADMIN accounts included, so only the owner's screen may call this.
 */

const DELEGATION = "/api/v1/admin/delegation"
export const AUDIT_PAGE_SIZE = 20

export const AUDIT_ACTIONS = ["INVITE_CREATED", "INVITE_CANCELLED", "GRANT_ACTIVATED", "GRANT_REVOKED", "MFA_VERIFIED", "MFA_LOCKED"] as const
export type DelegationAuditAction = (typeof AUDIT_ACTIONS)[number]

export interface Grant {
    grantId: string
    accountId: string
    nickname: string | null
    maskedEmail: string | null
    grantType: GrantType
    /** False once the account was suspended or its role changed. It never comes back by itself. */
    active: boolean
    grantedAt: string | null
}

export interface Invite {
    inviteId: string
    maskedEmail: string | null
    grantType: GrantType
    createdAt: string | null
    expiresAt: string | null
    expired: boolean
}

export interface Directory {
    grants: Grant[]
    /** Only invites nobody has used or cancelled. */
    invites: Invite[]
}

export interface IssuedInvite {
    inviteId: string
    /** Given out this once. The server keeps only its hash. */
    inviteToken: string
    maskedEmail: string | null
    grantType: GrantType
    expiresAt: string | null
}

export interface DelegationAudit {
    auditId: string
    action: DelegationAuditAction | "UNKNOWN"
    grantType: GrantType | null
    actorId: string | null
    targetId: string | null
    createdAt: string | null
}

const parseGrant = (value: unknown): Grant => {
    const raw = readRecord(value)
    return {
        grantId: readId(raw.grantId),
        accountId: readId(raw.accountId),
        nickname: readText(raw.nickname),
        maskedEmail: readMaskedEmail(raw.maskedEmail),
        grantType: readOneOf(raw.grantType, GRANT_TYPES),
        active: readFlag(raw.active),
        grantedAt: readInstant(raw.grantedAt),
    }
}

const parseInvite = (value: unknown): Invite => {
    const raw = readRecord(value)
    return {
        inviteId: readId(raw.inviteId),
        maskedEmail: readMaskedEmail(raw.maskedEmail),
        grantType: readOneOf(raw.grantType, GRANT_TYPES),
        createdAt: readInstant(raw.createdAt),
        expiresAt: readInstant(raw.expiresAt),
        expired: readFlag(raw.expired),
    }
}

const parseDirectory = (value: unknown): Directory => {
    const raw = readRecord(value)
    return { grants: readList(raw.grants, parseGrant), invites: readList(raw.invites, parseInvite) }
}

/** The grant must be the one that was asked for: the owner is about to pass this link on. */
const parseIssued =
    (requested: GrantType) =>
    (value: unknown): IssuedInvite => {
        const raw = readRecord(value)
        const { inviteToken } = raw
        if (typeof inviteToken !== "string" || !/^[0-9a-f]{64}$/.test(inviteToken) || raw.grantType !== requested) malformed()
        return {
            inviteId: readId(raw.inviteId),
            inviteToken,
            maskedEmail: readMaskedEmail(raw.maskedEmail),
            grantType: requested,
            expiresAt: readInstant(raw.expiresAt),
        }
    }

const parseAudit = (value: unknown): DelegationAudit => {
    const raw = readRecord(value)
    return {
        auditId: readId(raw.auditId),
        action: AUDIT_ACTIONS.find((action) => action === raw.action) ?? "UNKNOWN",
        grantType: GRANT_TYPES.find((type) => type === raw.grantType) ?? null,
        actorId: readOptionalId(raw.actorId),
        targetId: readOptionalId(raw.targetId),
        createdAt: readInstant(raw.createdAt),
    }
}

/** The answer has no page numbers, only the total. */
const parseAuditPage =
    (page: number) =>
    (value: unknown): PageResult<DelegationAudit> => {
        const raw = readRecord(value)
        const totalItems = readCount(raw.totalElements)
        return { items: readList(raw.content, parseAudit), page, totalItems, totalPages: Math.ceil(totalItems / AUDIT_PAGE_SIZE) }
    }

/** What the owner typed. Null unless it looks like one address; the server decides. */
export function readEmail(text: string): string | null {
    const email = text.trim()
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

export function createDelegationApi(options: StaffApiOptions) {
    const call = createStaffCall(options)
    const { http } = options
    return {
        /** Null when this server has no delegation yet. */
        getDirectory: (signal?: AbortSignal): Promise<Directory | null> =>
            orClosed(call(() => http.get(DELEGATION, { signal }), parseDirectory)),
        /** Sends no email. An earlier invite for the same address and grant stops working. */
        invite: (email: string, grantType: GrantType): Promise<IssuedInvite> =>
            call(() => http.post(`${DELEGATION}/invites`, { email, grantType }), parseIssued(grantType)),
        cancelInvite: (inviteId: string): Promise<void> => call(async () => http.delete(`${DELEGATION}/invites/${readId(inviteId)}`), readNoContent),
        /** Effective on that person's next request. */
        revoke: (grantId: string): Promise<void> => call(async () => http.delete(`${DELEGATION}/grants/${readId(grantId)}`), readNoContent),
        getAudit: (page: number, signal?: AbortSignal): Promise<PageResult<DelegationAudit>> =>
            call(() => http.get(`${DELEGATION}/audit`, { signal, params: { page, size: AUDIT_PAGE_SIZE } }), parseAuditPage(page)),
    }
}
