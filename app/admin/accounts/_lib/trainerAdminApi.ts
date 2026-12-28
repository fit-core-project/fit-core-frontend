import { isCanceledError } from "@/lib/axios/requestPolicy"

/**
 * Trainer-account API adapter: the only file that knows endpoint paths, DTO field names and enum values.
 * When the backend contract moves, change it here. Known mismatches are listed in capacity-adminui-wiring.md.
 *
 * - The backend record AccountViews (V14) defines the account, application and audit DTOs.
 * - trainer-capacity-contract.md (V20) defines approval with a capacity and the capacity endpoints.
 * - GET /api/admin/accounts/{accountId} returns only active links and counts.
 * - Responses are copied field by field, so an unlisted field (real name, health record) never reaches the UI.
 * - /me is strict: an unknown role or status is a failure, never a default. In lists an unknown enum value
 *   becomes "UNKNOWN", which the UI labels as unconfirmed and offers no action for.
 */

export const PAGE_SIZE = 20

export const ROLES = ["ADMIN", "TRAINER", "MEMBER"] as const
export const APPLICATION_STATES = ["NONE", "PENDING", "APPROVED", "REJECTED", "REVOKED"] as const
export const ACCOUNT_STATUSES = ["ACTIVE", "SLEEP", "BANNED"] as const
/** V14 sends APPROVED, SUSPENDED or null. REVOKED is from the draft and only keeps its label. */
export const TRAINER_STATUSES = ["APPROVED", "SUSPENDED", "REVOKED"] as const
export const APPLICATION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "REVOKED"] as const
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
] as const
const LINK_STATUSES = ["ACTIVE", "ENDED"] as const

/** The range the server accepts for a trainer's maximum number of active members. */
export const CAPACITY_MIN = 1
export const CAPACITY_MAX = 10_000

export type Role = (typeof ROLES)[number]
/** core.md: the state in GET /api/trainer/me. Not the same set as ApplicationStatus. */
export type ApplicationState = (typeof APPLICATION_STATES)[number]
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]
export type TrainerStatus = (typeof TRAINER_STATUSES)[number]
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]
export type ReasonCode = (typeof REASON_CODES)[number]
export type AuditAction = (typeof AUDIT_ACTIONS)[number]
export type LinkStatus = (typeof LINK_STATUSES)[number]

/** An enum value this build does not know. */
export type Unknown = "UNKNOWN"

export interface TrainerAccess {
    role: Role
    applicationStatus: ApplicationState
}

export interface MyApplication {
    applicationId: string
    displayName: string | null
    introduction: string | null
    status: ApplicationStatus | Unknown
    reasonCode: ReasonCode | Unknown | null
    submittedAt: string | null
    decidedAt: string | null
}

export interface AdminApplication extends MyApplication {
    accountId: string | null
    nickname: string | null
    maskedEmail: string | null
    /** Null when the applicant has left since applying. Absent when the reply did not describe the applicant at all. */
    applicant?: AccountSummary | null
    /** Social logins on the account. With two or more, the owner must confirm who applied before approving. */
    linkedProviders?: string[]
}

export interface AccountSummary {
    accountId: string
    nickname: string | null
    maskedEmail: string | null
    status: AccountStatus | Unknown
    role: Role | Unknown
    trainerStatus: TrainerStatus | Unknown | null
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

export interface ApplicationInput {
    displayName: string
    introduction: string | null
    noticeVersion: string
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

export interface TrainerApproval {
    applicationId: string
    /** The applicant shown to the admin. When known, the reply must be about the same account. */
    accountId: string | null
    reasonCode: ReasonCode
    maxMembers: number | null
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

type Raw = Record<string, unknown>

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/
/** Fixed tokens such as "TRAINER/ACTIVE", or a bare number up to 5 digits for a capacity. */
const STATE_PATTERN = /^(?:[A-Z_]{1,32}(?:[/,:|][A-Z_]{1,32}){0,3}|\d{1,5})$/

const isRecord = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value)

/** Ids go into URL paths, so "..", "/" and "?" must never pass. */
export const isIdentifier = (value: unknown): value is string => typeof value === "string" && ID_PATTERN.test(value)

function malformed(): never {
    throw new TrainerAdminError("malformed")
}

const readRecord = (value: unknown): Raw => (isRecord(value) ? value : malformed())
const readId = (value: unknown): string => (isIdentifier(value) ? value : malformed())
const readOptionalId = (value: unknown): string | null => (isIdentifier(value) ? value : null)
const readCount = (value: unknown): number | null =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null

function readEnum<T extends string>(value: unknown, allowed: readonly T[]): T | Unknown {
    return allowed.find((item) => item === value) ?? "UNKNOWN"
}

function readOptionalEnum<T extends string>(value: unknown, allowed: readonly T[]): T | Unknown | null {
    return value === null || value === undefined ? null : readEnum(value, allowed)
}

/** User-written text. Control and bidi-override characters are removed because they can disguise a name. */
function readText(value: unknown): string | null {
    if (typeof value !== "string") return null
    return value.replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim() || null
}

/** Hides an address the backend forgot to mask. */
function readMaskedEmail(value: unknown): string | null {
    const text = readText(value)
    return text && /[*•●]/.test(text) ? text : null
}

/** UTC per core.md. A timestamp without an offset is read as UTC, not as the browser's local time. */
function readInstant(value: unknown): string | null {
    if (typeof value !== "string") return null
    const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Audit states are fixed tokens. Anything else (JSON, free text) could hold personal data and is not shown. */
const readState = (value: unknown): string | null => (typeof value === "string" && STATE_PATTERN.test(value) ? value : null)

function parseAccess(value: unknown): TrainerAccess {
    const raw = readRecord(value)
    const role = readEnum(raw.role, ROLES)
    const applicationStatus = readEnum(raw.applicationStatus, APPLICATION_STATES)
    if (role === "UNKNOWN" || applicationStatus === "UNKNOWN") malformed()
    return { role, applicationStatus }
}

function parseApplication(value: unknown): MyApplication {
    const raw = readRecord(value)
    return {
        applicationId: readId(raw.applicationId),
        displayName: readText(raw.displayName),
        introduction: readText(raw.introduction),
        status: readEnum(raw.status, APPLICATION_STATUSES),
        reasonCode: readOptionalEnum(raw.reasonCode, REASON_CODES),
        submittedAt: readInstant(raw.submittedAt),
        decidedAt: readInstant(raw.decidedAt),
    }
}

/** V14 nests {application, account, linkedProviders}. The flat draft shape is still read, without applicant details. */
function parseAdminApplication(value: unknown): AdminApplication {
    const raw = readRecord(value)
    if (!("application" in raw)) {
        return {
            ...parseApplication(raw),
            accountId: readOptionalId(raw.accountId),
            nickname: readText(raw.nickname),
            maskedEmail: readMaskedEmail(raw.maskedEmail),
        }
    }
    // A missing account must not read as "the applicant left", nor missing providers as "only one login".
    if (raw.account === undefined || !Array.isArray(raw.linkedProviders)) malformed()
    const applicant = raw.account === null ? null : parseAccount(raw.account)
    return {
        ...parseApplication(raw.application),
        accountId: applicant?.accountId ?? null,
        nickname: applicant?.nickname ?? null,
        maskedEmail: applicant?.maskedEmail ?? null,
        applicant,
        linkedProviders: raw.linkedProviders.map((provider) => readText(provider) ?? malformed()),
    }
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
    return {
        auditId: readId(raw.auditId),
        action: readEnum(raw.action, AUDIT_ACTIONS),
        actorId: readOptionalId(raw.actorId),
        targetId: readOptionalId(raw.targetId),
        reasonCode: readOptionalEnum(raw.reasonCode, REASON_CODES),
        beforeState: readState(raw.beforeState),
        afterState: readState(raw.afterState),
        createdAt: readInstant(raw.createdAt),
    }
}

/** Spring `Page`, or the newer `PagedModel` shape that nests the numbers under `page`. */
const parsePage =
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

function parseAction(value: unknown): ActionResult {
    const { changed } = readRecord(value)
    return typeof changed === "boolean" ? { changed } : malformed()
}

const parseAccountAction =
    (accountId: string) =>
    (value: unknown): ActionResult => {
        const raw = readRecord(value)
        return raw.accountId === accountId ? { ...parseAction(raw), account: parseAccountState(raw) } : malformed()
    }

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
    delete(url: string, config?: RequestConfig): Promise<unknown>
}

export type CapacityAdminHttp = Pick<TrainerAdminHttp, "get" | "post"> & {
    put(url: string, data?: unknown, config?: RequestConfig): Promise<unknown>
}

interface ApiOptions<Http> {
    http: Http
    enabled: boolean
    isDemo: () => boolean
}

/** Sends nothing while the flag is off or in demo mode, and turns every failure into a TrainerAdminError. */
const createCall =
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
const applicationUrl = (applicationId: string, action: "/approve" | "/reject") =>
    `/api/admin/trainer-applications/${readId(applicationId)}${action}`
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

        /** One request: the server saves the capacity in the same transaction as the approval. */
        approveTrainer: ({ applicationId, accountId, reasonCode, maxMembers }: TrainerApproval): Promise<ActionResult> =>
            call(
                () =>
                    http.post(applicationUrl(applicationId, "/approve"), {
                        reasonCode,
                        maxMembers: requireCapacityValue(maxMembers),
                    }),
                accountId === null ? parseAction : parseAccountAction(accountId),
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

        /** Null when the member has no application. */
        async getMyApplication(signal?: AbortSignal): Promise<MyApplication | null> {
            try {
                return await call(() => http.get("/api/trainer-applications/me", { signal }), parseApplication)
            } catch (cause) {
                const error = toTrainerAdminError(cause)
                if (error.code === "APPLICATION_NOT_FOUND") return null
                throw error
            }
        },

        /** Returns the existing application when one is already pending. */
        submitApplication: ({ displayName, introduction, noticeVersion }: ApplicationInput): Promise<MyApplication> =>
            call(
                () => http.post("/api/trainer-applications", { displayName, introduction, noticeVersion, confirmed: true }),
                parseApplication,
            ),

        withdrawApplication: (): Promise<void> => call(() => http.delete("/api/trainer-applications/me"), () => undefined),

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

        revokeTrainer: (accountId: string, reasonCode: ReasonCode): Promise<ActionResult> =>
            call(
                () => http.post(`/api/admin/trainers/${readId(accountId)}/revoke`, { reasonCode }),
                parseAccountAction(accountId),
            ),

        /** The status is required: without one the backend answers with PENDING only, not with every application. */
        listApplications: (
            { status, page }: { status: ApplicationStatus; page: number },
            signal?: AbortSignal,
        ): Promise<PageResult<AdminApplication>> =>
            call(
                () => http.get("/api/admin/trainer-applications", { signal, params: { status, page, size: PAGE_SIZE } }),
                parsePage(parseAdminApplication),
            ),

        rejectApplication: (applicationId: string, reasonCode: ReasonCode): Promise<ActionResult> =>
            call(() => http.post(applicationUrl(applicationId, "/reject"), { reasonCode }), parseAction),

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
