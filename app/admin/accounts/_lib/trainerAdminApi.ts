import { isCanceledError } from "@/lib/axios/requestPolicy"

/**
 * Trainer-account API adapter: the only file that knows endpoint paths, DTO field names and enum values.
 * When the backend contract moves, change it here. Known mismatches are listed in capacity-adminui-wiring.md.
 *
 * - The backend record AccountViews (V14) defines the account and audit DTOs.
 * - trainer-capacity-contract.md (V20) defines the capacity endpoints.
 * - POST /api/admin/accounts/{accountId}/role is the only call that gives or takes a role, ADMIN included. Only the
 *   owner may send it, and nobody can apply for a role.
 * - `owner` is a boolean on /me (the signed-in account) and on every account (the target). On /me anything but true
 *   means "not the owner". On an account anything but a boolean is null: unconfirmed, so nothing may be changed.
 * - GET /api/admin/accounts/{accountId} returns only active links and counts.
 * - Responses are copied field by field, so an unlisted field (real name, health record) never reaches the UI.
 * - /me is strict: an unknown role is a failure, never a default. In lists an unknown enum value
 *   becomes "UNKNOWN", which the UI labels as unconfirmed and offers no action for.
 */

export const PAGE_SIZE = 20

export const ROLES = ["ADMIN", "TRAINER", "MEMBER"] as const
export const ACCOUNT_STATUSES = ["ACTIVE", "SLEEP", "BANNED"] as const
/** V14 sends APPROVED, SUSPENDED or null. REVOKED is from the draft and only keeps its label. */
export const TRAINER_STATUSES = ["APPROVED", "SUSPENDED", "REVOKED"] as const
export const REASON_CODES = [
    "INCOMPLETE_APPLICATION",
    "IDENTITY_UNCONFIRMED",
    "POLICY_VIOLATION",
    "SECURITY_RISK",
    "OWNER_REQUEST",
    "OTHER",
] as const
/** Also the filter choices: a value the backend enum does not have is refused with 400. */
export const AUDIT_ACTIONS = [
    "APPLICATION_APPROVED",
    "APPLICATION_REJECTED",
    "TRAINER_REVOKED",
    "ACCOUNT_SUSPENDED",
    "ACCOUNT_RESTORED",
    "MASTER_BOOTSTRAPPED",
    "MASTER_REPLACED",
    // Named by the operations contract (09, O2), which counts every account audit action.
    "TRAINER_GRANTED",
    "ADMIN_GRANTED",
] as const
/** PAUSED is open but takes no seat (active.md). */
const LINK_STATUSES = ["ACTIVE", "PAUSED", "ENDED"] as const

/** The range the server accepts for a trainer's maximum number of active members. */
export const CAPACITY_MIN = 1
export const CAPACITY_MAX = 10_000

export type Role = (typeof ROLES)[number]
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]
export type TrainerStatus = (typeof TRAINER_STATUSES)[number]
export type ReasonCode = (typeof REASON_CODES)[number]
export type AuditAction = (typeof AUDIT_ACTIONS)[number]
export type LinkStatus = (typeof LINK_STATUSES)[number]

/** An enum value this build does not know. */
export type Unknown = "UNKNOWN"

export interface TrainerAccess {
    role: Role
    /** True only when the server said so for an ADMIN. The one account that may change roles. */
    owner: boolean
}

export interface AccountSummary {
    accountId: string
    nickname: string | null
    maskedEmail: string | null
    status: AccountStatus | Unknown
    role: Role | Unknown
    trainerStatus: TrainerStatus | Unknown | null
    /** Whether this is the owner's account, which nobody may change. Null when the server did not say. */
    owner: boolean | null
    /** Not in V14, so usually null. */
    activeLinkCount: number | null
    createdAt: string | null
}

export type AccountState = Pick<AccountSummary, "status" | "role" | "trainerStatus">

export interface AccountLink {
    linkId: string
    /** Null when the backend did not say which side this account is on. */
    accountIsTrainer: boolean | null
    counterpartAccountId: string | null
    counterpartNickname: string | null
    status: LinkStatus | Unknown
    activeShareCount: number | null
    linkedAt: string | null
    endedAt: string | null
}

export interface AccountDetail extends AccountSummary {
    links: AccountLink[]
}

export interface AuditLog {
    auditId: string
    action: AuditAction | Unknown
    /** The server's own name of an action this build does not know, so no entry hides what was done. */
    unknownAction: string | null
    /** The admin's account id. Null when the server configuration made the change or the account was deleted. */
    actorId: string | null
    /** Always an account id, also for decisions on applications. */
    targetId: string | null
    reasonCode: ReasonCode | Unknown | null
    beforeState: string | null
    afterState: string | null
    createdAt: string | null
}

export interface PageResult<T> {
    items: T[]
    page: number
    totalPages: number
    totalItems: number
}

export interface AccountSearch {
    queryType?: "EMAIL_EXACT" | "NICKNAME_PREFIX"
    query?: string
    role?: Role
    status?: AccountStatus
    page: number
}

export interface AuditFilter {
    action?: AuditAction
    targetId?: string
    /** UTC ISO-8601 instants. V14 ignores both, so the screen must not offer them until the backend filters by them. */
    from?: string
    to?: string
}

export interface ActionResult {
    changed: boolean
    /** The account after the decision, as the server reported it. */
    account?: AccountState
}

export interface Capacity {
    /** Null until an admin saves one. The trainer cannot approve new members before that. */
    maxMembers: number | null
    activeCount: number
    remaining: number
}

export type FailureKind =
    | "disabled"
    | "demo"
    | "canceled"
    | "unauthenticated"
    | "forbidden"
    | "not-found"
    | "conflict"
    | "invalid"
    | "rate-limited"
    | "unreachable"
    | "server"
    | "malformed"

/** Carries only a kind and a server code. The axios error is dropped because it holds the token and request body. */
export class TrainerAdminError extends Error {
    readonly kind: FailureKind
    readonly code: string | null

    constructor(kind: FailureKind, code: string | null = null) {
        super(kind)
        this.name = "TrainerAdminError"
        this.kind = kind
        this.code = code
    }
}

/** The caller may no longer use these screens at all, so the gate must close. */
export function isAccessFailure(error: TrainerAdminError): boolean {
    return ["unauthenticated", "forbidden", "disabled", "demo"].includes(error.kind)
}

/** A write whose result was not received: the server may or may not have applied it. */
export function isOutcomeUnknown(error: TrainerAdminError): boolean {
    return ["unreachable", "server", "malformed", "canceled"].includes(error.kind)
}

export type Raw = Record<string, unknown>

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/
/** Fixed tokens such as "TRAINER/ACTIVE", or a bare number up to 5 digits for a capacity. */
const STATE_PATTERN = /^(?:[A-Z_]{1,32}(?:[/,:|][A-Z_]{1,32}){0,3}|\d{1,5})$/

export const isRecord = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value)

/** Ids go into URL paths, so "..", "/" and "?" must never pass. */
export const isIdentifier = (value: unknown): value is string => typeof value === "string" && ID_PATTERN.test(value)

export function malformed(): never {
    throw new TrainerAdminError("malformed")
}

export const readRecord = (value: unknown): Raw => (isRecord(value) ? value : malformed())
const readId = (value: unknown): string => (isIdentifier(value) ? value : malformed())
const readOptionalId = (value: unknown): string | null => (isIdentifier(value) ? value : null)
export const readCount = (value: unknown): number | null =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null
/** An upper-case server name such as "CAPACITY_CHANGED". Free text never passes. */
export const readCode = (value: unknown): string | null => (typeof value === "string" && CODE_PATTERN.test(value) ? value : null)

function readEnum<T extends string>(value: unknown, allowed: readonly T[]): T | Unknown {
    return allowed.find((item) => item === value) ?? "UNKNOWN"
}

function readOptionalEnum<T extends string>(value: unknown, allowed: readonly T[]): T | Unknown | null {
    return value === null || value === undefined ? null : readEnum(value, allowed)
}

/** User-written text. Control and bidi-override characters are removed because they can disguise a name. */
export function readText(value: unknown): string | null {
    if (typeof value !== "string") return null
    return value.replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim() || null
}

/** Hides an address the backend forgot to mask. */
function readMaskedEmail(value: unknown): string | null {
    const text = readText(value)
    return text && /[*•●]/.test(text) ? text : null
}

/** UTC per core.md. A timestamp without an offset is read as UTC, not as the browser's local time. */
export function readInstant(value: unknown): string | null {
    if (typeof value !== "string") return null
    const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Audit states are fixed tokens. Anything else (JSON, free text) could hold personal data and is not shown. */
const readState = (value: unknown): string | null => (typeof value === "string" && STATE_PATTERN.test(value) ? value : null)

function parseAccess(value: unknown): TrainerAccess {
    const raw = readRecord(value)
    const role = readEnum(raw.role, ROLES)
    if (role === "UNKNOWN") malformed()
    return { role, owner: role === "ADMIN" && raw.owner === true }
}

const parseAccountState = (raw: Raw): AccountState => ({
    status: readEnum(raw.status, ACCOUNT_STATUSES),
    role: readEnum(raw.role, ROLES),
    trainerStatus: readOptionalEnum(raw.trainerStatus, TRAINER_STATUSES),
})

function parseAccount(value: unknown): AccountSummary {
    const raw = readRecord(value)
    return {
        accountId: readId(raw.accountId),
        nickname: readText(raw.nickname),
        maskedEmail: readMaskedEmail(raw.maskedEmail),
        ...parseAccountState(raw),
        owner: typeof raw.owner === "boolean" ? raw.owner : null,
        activeLinkCount: readCount(raw.activeLinkCount),
        createdAt: readInstant(raw.createdAt),
    }
}

function parseLink(value: unknown): AccountLink {
    const raw = readRecord(value)
    return {
        linkId: readId(raw.linkId),
        accountIsTrainer: typeof raw.accountIsTrainer === "boolean" ? raw.accountIsTrainer : null,
        counterpartAccountId: readOptionalId(raw.counterpartAccountId),
        counterpartNickname: readText(raw.counterpartNickname),
        status: readEnum(raw.status, LINK_STATUSES),
        activeShareCount: readCount(raw.activeShareCount),
        linkedAt: readInstant(raw.linkedAt),
        endedAt: readInstant(raw.endedAt),
    }
}

/** The id must match the request, so a decision is never sent for an account other than the one on screen. */
const parseDetail =
    (accountId: string) =>
    (value: unknown): AccountDetail => {
        const raw = readRecord(value)
        const summary = parseAccount(raw)
        if (summary.accountId !== accountId || !Array.isArray(raw.links)) malformed()
        return { ...summary, links: raw.links.map(parseLink) }
    }

function parseAudit(value: unknown): AuditLog {
    const raw = readRecord(value)
    const action = readEnum(raw.action, AUDIT_ACTIONS)
    return {
        auditId: readId(raw.auditId),
        action,
        unknownAction: action === "UNKNOWN" ? readCode(raw.action) : null,
        actorId: readOptionalId(raw.actorId),
        targetId: readOptionalId(raw.targetId),
        reasonCode: readOptionalEnum(raw.reasonCode, REASON_CODES),
        beforeState: readState(raw.beforeState),
        afterState: readState(raw.afterState),
        createdAt: readInstant(raw.createdAt),
    }
}

/** Spring `Page`, or the newer `PagedModel` shape that nests the numbers under `page`. */
export const parsePage =
    <T>(parseItem: (value: unknown) => T) =>
    (value: unknown): PageResult<T> => {
        const raw = readRecord(value)
        const meta = isRecord(raw.page) ? raw.page : raw
        const page = readCount(meta.number)
        const totalPages = readCount(meta.totalPages)
        const totalItems = readCount(meta.totalElements)
        if (!Array.isArray(raw.content) || page === null || totalPages === null || totalItems === null) malformed()
        return { items: raw.content.map(parseItem), page, totalPages, totalItems }
    }

const parseAccountAction =
    (accountId: string) =>
    (value: unknown): ActionResult => {
        const raw = readRecord(value)
        const { changed } = raw
        return raw.accountId === accountId && typeof changed === "boolean" ? { changed, account: parseAccountState(raw) } : malformed()
    }

/** 204 has no body. Any other content (a proxy page, another DTO) does not confirm that the role was changed. */
const parseNoContent = (value: unknown): void => (value === "" || value === null || value === undefined ? undefined : malformed())

const isCapacityValue = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= CAPACITY_MIN && value <= CAPACITY_MAX

/** All three numbers must be there and agree. A wrong "remaining" would tell the admin a seat is free when it is not. */
function parseCapacity(value: unknown): Capacity {
    const raw = readRecord(value)
    const maxMembers = raw.maxMembers === null ? null : isCapacityValue(raw.maxMembers) ? raw.maxMembers : malformed()
    const activeCount = readCount(raw.activeCount) ?? malformed()
    const remaining = Math.max(0, (maxMembers ?? 0) - activeCount)
    return raw.remaining === remaining ? { maxMembers, activeCount, remaining } : malformed()
}

const parseSavedCapacity =
    (requested: number) =>
    (value: unknown): Capacity => {
        const capacity = parseCapacity(value)
        return capacity.maxMembers === requested ? capacity : malformed()
    }

/** The last check before a capacity leaves the browser. The server checks again. */
const requireCapacityValue = (value: unknown): number => {
    if (!isCapacityValue(value)) throw new TrainerAdminError("invalid")
    return value
}

function kindForStatus(status: unknown, code: string | null): FailureKind {
    switch (status) {
        case 400:
        case 422:
            return "invalid"
        case 401:
            return "unauthenticated"
        case 403:
            return "forbidden"
        case 404:
            return code === "FEATURE_DISABLED" ? "disabled" : "not-found"
        case 409:
            return "conflict"
        case 429:
            return "rate-limited"
        default:
            return "server"
    }
}

export function toTrainerAdminError(error: unknown): TrainerAdminError {
    if (error instanceof TrainerAdminError) return error
    if (isCanceledError(error)) return new TrainerAdminError("canceled")
    const response = isRecord(error) && isRecord(error.response) ? error.response : null
    if (!response) return new TrainerAdminError("unreachable")
    const body = response.data
    const code = isRecord(body) && typeof body.code === "string" && CODE_PATTERN.test(body.code) ? body.code : null
    return new TrainerAdminError(kindForStatus(response.status, code), code)
}

interface RequestConfig {
    signal?: AbortSignal
    params?: Record<string, string | number>
}

/** The part of AxiosController used here. Its interceptor already unwraps `response.data`. */
export interface TrainerAdminHttp {
    get(url: string, config?: RequestConfig): Promise<unknown>
    post(url: string, data?: unknown, config?: RequestConfig): Promise<unknown>
}

export type CapacityAdminHttp = Pick<TrainerAdminHttp, "get"> & {
    put(url: string, data?: unknown, config?: RequestConfig): Promise<unknown>
}

export interface ApiOptions<Http> {
    http: Http
    enabled: boolean
    isDemo: () => boolean
}

/** Sends nothing while the flag is off or in demo mode, and turns every failure into a TrainerAdminError. */
export const createCall =
    ({ enabled, isDemo }: Pick<ApiOptions<unknown>, "enabled" | "isDemo">) =>
    async <T>(request: () => Promise<unknown>, parse: (value: unknown) => T): Promise<T> => {
        if (!enabled) throw new TrainerAdminError("disabled")
        if (isDemo()) throw new TrainerAdminError("demo")
        try {
            return parse(await request())
        } catch (error) {
            throw toTrainerAdminError(error)
        }
    }

const accountUrl = (accountId: string, action = "") => `/api/admin/accounts/${readId(accountId)}${action}`
const capacityUrl = (accountId: string) => `/api/admin/trainers/${readId(accountId)}/capacity`

/** Everything that decides how many members a trainer may have. Kept apart so each call needs an explicit number. */
export function createCapacityAdminApi({ http, enabled, isDemo }: ApiOptions<CapacityAdminHttp>) {
    const call = createCall({ enabled, isDemo })

    return {
        /**
         * Null when the server gives no capacity for this account: membership is switched off, the endpoint is not
         * deployed, or the account is not a trainer. Only the capacity closes then, so the admin can still suspend the
         * account. 401 still fails, and a write that gets 403 closes the screens as usual.
         */
        async getCapacity(accountId: string, signal?: AbortSignal): Promise<Capacity | null> {
            try {
                return await call(() => http.get(capacityUrl(accountId), { signal }), parseCapacity)
            } catch (cause) {
                const error = toTrainerAdminError(cause)
                if (error.kind === "forbidden" || error.kind === "not-found" || error.code === "FEATURE_DISABLED") return null
                throw error
            }
        },

        setCapacity: (accountId: string, maxMembers: number): Promise<Capacity> =>
            call(
                () => http.put(capacityUrl(accountId), { maxMembers: requireCapacityValue(maxMembers) }),
                parseSavedCapacity(maxMembers),
            ),
    }
}

export function createTrainerAdminApi({ http, enabled, isDemo }: ApiOptions<TrainerAdminHttp>) {
    const call = createCall({ enabled, isDemo })

    return {
        /** A plain 404 means this backend does not have the feature yet. */
        async getAccess(signal?: AbortSignal): Promise<TrainerAccess> {
            try {
                return await call(() => http.get("/api/trainer/me", { signal }), parseAccess)
            } catch (cause) {
                const error = toTrainerAdminError(cause)
                throw error.kind === "not-found" ? new TrainerAdminError("disabled", error.code) : error
            }
        },

        /** POST body, so the search text stays out of URLs and access logs. */
        searchAccounts: (search: AccountSearch, signal?: AbortSignal): Promise<PageResult<AccountSummary>> =>
            call(
                () =>
                    http.post(
                        "/api/admin/accounts/search",
                        {
                            ...(search.queryType && search.query ? { queryType: search.queryType, query: search.query } : {}),
                            ...(search.role ? { role: search.role } : {}),
                            ...(search.status ? { status: search.status } : {}),
                            page: search.page,
                            size: PAGE_SIZE,
                        },
                        { signal },
                    ),
                parsePage(parseAccount),
            ),

        /** Load details only for the account the admin opened. */
        getAccount: (accountId: string, signal?: AbortSignal): Promise<AccountDetail> =>
            call(() => http.get(accountUrl(accountId), { signal }), parseDetail(accountId)),

        suspendAccount: (accountId: string, reasonCode: ReasonCode): Promise<ActionResult> =>
            call(() => http.post(accountUrl(accountId, "/suspend"), { reasonCode }), parseAccountAction(accountId)),

        restoreAccount: (accountId: string, reasonCode: ReasonCode, restoreTrainer: boolean): Promise<ActionResult> =>
            call(
                () => http.post(accountUrl(accountId, "/restore"), { reasonCode, restoreTrainer }),
                parseAccountAction(accountId),
            ),

        /**
         * Only through changeRoleAs, which checks that the owner is asking. The 204 reply describes nothing, so load the
         * account again afterwards. The role is checked here too, whatever the caller was typed as.
         */
        changeRole: (accountId: string, role: Role): Promise<void> =>
            call(async () => {
                if (!ROLES.includes(role)) throw new TrainerAdminError("invalid")
                return http.post(accountUrl(accountId, "/role"), { role })
            }, parseNoContent),

        listAuditLogs: (filter: AuditFilter, page: number, signal?: AbortSignal): Promise<PageResult<AuditLog>> =>
            call(
                () =>
                    http.get("/api/admin/audit-logs", {
                        signal,
                        params: {
                            ...(filter.action ? { action: filter.action } : {}),
                            ...(filter.targetId ? { targetId: readId(filter.targetId) } : {}),
                            ...(filter.from ? { from: filter.from } : {}),
                            ...(filter.to ? { to: filter.to } : {}),
                            page,
                            size: PAGE_SIZE,
                        },
                    }),
                parsePage(parseAudit),
            ),
    }
}
