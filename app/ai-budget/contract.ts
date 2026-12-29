/**
 * DTOs of GET /api/trainer/ai-budget/me and GET /api/admin/ai-budget (trainer-cost-contract.md) and their guards.
 * The guards are strict because these answers unlock a paid path: anything unexpected throws, and every screen
 * treats a throw as locked. Error messages name the field, never the value.
 */
import { ContractError, utcInstant } from "@/app/trainer/contract"

export const FEATURES = ["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT", "IMAGE"] as const
const POOLS = ["MEMBER", "TRAINER"] as const
const STATES = ["OFF", "OK", "WARN", "LIMIT", "STOP"] as const
const SCOPES = ["MASTER", "SANDBOX", "SANDBOX_TRAINER", "SANDBOX_MEMBER", "ACCOUNT"] as const

export type BudgetFeature = (typeof FEATURES)[number]
export type BudgetPool = (typeof POOLS)[number]
export type BudgetState = (typeof STATES)[number]
/** Whose counts these are: the verified owner's, one sandbox persona's, or those of any other account. */
export type QuotaScope = (typeof SCOPES)[number]

/** Daily caps fixed by the contract. A higher limit from the server is a contract violation, not a bonus. */
const DAILY_CAP: Record<BudgetFeature, number> = { ROUTINE: 5, DIET: 10, WORKOUT: 15, SUPPLEMENT: 10, IMAGE: 3 }

export interface FeatureLimit {
    feature: BudgetFeature
    limit: number
    used: number
    remaining: number
}

/** "closed": the counts of this account are used up for today. What locks all of AI is `enabled` and `blockReason`. */
export type Availability = "available" | "closed"

/** One account's own allowance: a member, a trainer or an admin. */
export interface MemberBudget {
    /** Only populated for the trainer's own real ACCOUNT response. Missing is not zero. */
    sharedAvailableCredits?: number
    /** Still part of the DTO and checked for shape. It does not lock AI: `enabled`, `blockReason` and `availability` do. */
    approved: boolean
    enabled: boolean
    /** Korean calendar day the counts belong to, yyyy-MM-dd. */
    dayKst: string
    /**
     * What decides whether a feature can be used, and all that a member is told. A feature that is missing here stays
     * locked, except that the server keeps every count of a real member to itself (credits contract C4): then all are open
     * until `blockReason` or a refusal says otherwise.
     */
    availability: Partial<Record<BudgetFeature, Availability>>
    /**
     * For an unlimited account only `used` means something: show neither `limit` nor `remaining`. Empty for a member. Never
     * show any of it without `showsCounts`.
     */
    limits: FeatureLimit[]
    /** Set by the loader, and only for a role that may see its own counts. Missing means hidden. */
    showsCounts?: true
    blockReason: string | null
    /**
     * No personal daily counts apply. True only when the server said so for MASTER or an isolated role, never derived from a role or a token.
     * `enabled` and `blockReason` still lock: the global limits and the shared budget hold for this account too.
     */
    unlimited: boolean
    /** Null when an older server did not send it. */
    quotaScope: QuotaScope | null
}

/** USD amounts stay decimal strings; a float would shift cents. */
export interface PoolBudget {
    pool: BudgetPool
    limitUsd: string
    committedUsd: string
    heldUsd: string
    remainingUsd: string
}

export interface AdminBudget {
    /**
     * PREPAID: members, trainers and admins share one budget. Each pool then repeats the shared `limitUsd` and
     * `remainingUsd`, so only its `committedUsd` and `heldUsd` say something about that role. Null for any other answer.
     */
    mode: "PREPAID" | null
    enabled: boolean
    cycleId: string | null
    expiresAt: string | null
    grantUsd: string
    externalUsd: string
    qaHeldUsd: string
    /**
     * PREPAID only: money set aside for external QA runs, not a spent charge. It is a part of `externalUsd` and
     * `usedPercent`, and `remainingUsd` already excludes it, so it is for display and never added or subtracted again.
     * Null when the server does not send it.
     */
    externalTestReservationUsd: string | null
    reserveUsd: string
    committedUsd: string
    heldUsd: string
    remainingUsd: string
    /** 0-100 and above, reservations included. */
    usedPercent: number
    state: BudgetState
    pools: PoolBudget[]
    blockReason: string | null
}

type Fields = Record<string, unknown>

function fail(field: string): never {
    throw new ContractError(`ai-budget ${field}`)
}

const record = (value: unknown, field: string): Fields =>
    typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : fail(field)

const list = (value: unknown, field: string): unknown[] => (Array.isArray(value) ? value : fail(field))

const flag = (value: unknown, field: string): boolean => (typeof value === "boolean" ? value : fail(field))

const count = (value: unknown, max: number, field: string): number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : fail(field)

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], field: string): T =>
    allowed.find((item) => item === value) ?? fail(field)

const distinct = <T>(items: T[], key: (item: T) => string, field: string): T[] =>
    new Set(items.map(key)).size === items.length ? items : fail(field)

function nullableText(value: unknown, field: string): string | null {
    if (value === null) return null
    return typeof value === "string" && value.trim() !== "" ? value.trim() : fail(field)
}

const CODE = /^[A-Z][A-Z0-9_]{0,63}$/

/** Only a code is kept. Free text could carry personal data, so it is replaced, but it still counts as a block. */
function blockReason(value: unknown): string | null {
    const text = nullableText(value, "blockReason")
    return text === null || CODE.test(text) ? text : "UNSPECIFIED"
}

function day(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(field)
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : fail(field)
}

const DECIMAL = /^(-?)(\d{1,12})(?:\.(\d{1,18}))?(?:E([+-]?\d{1,2}))?$/i

/** Returns plain decimal text. Java's BigDecimal.toString() writes 0.00000000 as "0E-8", so exponents are expanded. */
function decimal(value: unknown, field: string): string {
    const match = typeof value === "string" ? DECIMAL.exec(value) : null
    if (!match) return fail(field)
    const [, sign, whole, fraction = "", exponent = "0"] = match
    const digits = whole + fraction
    const point = whole.length + Number(exponent)
    const padded = "0".repeat(Math.max(0, 1 - point)) + digits + "0".repeat(Math.max(0, point - digits.length))
    const split = Math.max(1, point)
    return sign + padded.slice(0, split) + (padded.length > split ? `.${padded.slice(split)}` : "")
}

const usd = (value: unknown, field: string): string => {
    const text = decimal(value, field)
    return text.startsWith("-") ? fail(field) : text
}

/** Older servers send neither field, which means the standard counts. Once one is sent, both have to be right. */
function parseQuota(d: Fields): Pick<MemberBudget, "unlimited" | "quotaScope"> {
    if (d.unlimited === undefined && d.quotaScope === undefined) return { unlimited: false, quotaScope: null }
    const quotaScope = oneOf(d.quotaScope, SCOPES, "quotaScope")
    return { unlimited: flag(d.unlimited, "unlimited") && (quotaScope === "MASTER" || quotaScope === "SANDBOX_TRAINER" || quotaScope === "SANDBOX_MEMBER"), quotaScope }
}

function parseLimit(value: unknown, unlimited: boolean): FeatureLimit {
    const d = record(value, "limits[]")
    const feature = oneOf(d.feature, FEATURES, "feature")
    if (unlimited) {
        // 5 used of 5 with 5 remaining is a valid answer here, so the numbers are not held against each other.
        const any = (key: "limit" | "used" | "remaining") => count(d[key], Number.MAX_SAFE_INTEGER, key)
        return { feature, limit: any("limit"), used: any("used"), remaining: any("remaining") }
    }
    const limit = count(d.limit, DAILY_CAP[feature], "limit")
    const used = count(d.used, Number.MAX_SAFE_INTEGER, "used")
    // Less than limit - used is possible (another cap applies); more would promise requests that do not exist.
    return { feature, limit, used, remaining: count(d.remaining, Math.max(0, limit - used), "remaining") }
}

/**
 * An empty list for an ordinary account is the server's way of not telling a member any count. It has named the scope since
 * before that, so an empty list without one, or for any other scope, still means that nothing is allowed.
 */
function availabilityOf(limits: FeatureLimit[], { unlimited, quotaScope }: Pick<MemberBudget, "unlimited" | "quotaScope">): MemberBudget["availability"] {
    const withheld = limits.length === 0 && quotaScope === "ACCOUNT"
    const states = withheld
        ? FEATURES.map((feature) => [feature, "available"])
        : limits.map(({ feature, remaining }) => [feature, unlimited || remaining > 0 ? "available" : "closed"])
    return Object.fromEntries(states)
}

/** A feature missing from `limits` is not an error here: see `availability`. */
export function parseMemberBudget(data: unknown): MemberBudget {
    const d = record(data, "me")
    const quota = parseQuota(d)
    const limits = distinct(list(d.limits, "limits").map((item) => parseLimit(item, quota.unlimited)), (item) => item.feature, "limits")
    return {
        approved: flag(d.approved, "approved"),
        enabled: flag(d.enabled, "enabled"),
        dayKst: day(d.dayKst, "dayKst"),
        availability: availabilityOf(limits, quota),
        limits: FEATURES.flatMap((feature) => limits.filter((item) => item.feature === feature)),
        blockReason: blockReason(d.blockReason),
        ...quota,
    }
}

function parsePool(value: unknown): PoolBudget {
    const d = record(value, "pools[]")
    return {
        pool: oneOf(d.pool, POOLS, "pool"),
        limitUsd: usd(d.limitUsd, "limitUsd"),
        committedUsd: usd(d.committedUsd, "committedUsd"),
        heldUsd: usd(d.heldUsd, "heldUsd"),
        remainingUsd: decimal(d.remainingUsd, "remainingUsd"),
    }
}

/** `remainingUsd` may be negative: an overrun must reach the owner instead of failing the whole screen. */
export function parseAdminBudget(data: unknown): AdminBudget {
    const d = record(data, "admin")
    const enabled = flag(d.enabled, "enabled")
    const pools = distinct(list(d.pools, "pools").map(parsePool), (item) => item.pool, "pools")
    if (enabled && pools.length < POOLS.length) fail("pools")
    const mode = d.mode === "PREPAID" ? "PREPAID" : null
    // Older servers leave the field out. Once sent, it is checked as strictly as every other amount.
    const testReservation = mode === "PREPAID" ? (d.externalTestReservationUsd ?? null) : null
    return {
        mode,
        enabled,
        cycleId: nullableText(d.cycleId, "cycleId"),
        expiresAt: d.expiresAt === null ? null : utcInstant(d.expiresAt, "ai-budget expiresAt"),
        grantUsd: usd(d.grantUsd, "grantUsd"),
        externalUsd: usd(d.externalUsd, "externalUsd"),
        qaHeldUsd: usd(d.qaHeldUsd, "qaHeldUsd"),
        externalTestReservationUsd: testReservation === null ? null : usd(testReservation, "externalTestReservationUsd"),
        reserveUsd: usd(d.reserveUsd, "reserveUsd"),
        committedUsd: usd(d.committedUsd, "committedUsd"),
        heldUsd: usd(d.heldUsd, "heldUsd"),
        remainingUsd: decimal(d.remainingUsd, "remainingUsd"),
        usedPercent:
            typeof d.usedPercent === "number" && Number.isFinite(d.usedPercent) && d.usedPercent >= 0
                ? d.usedPercent
                : fail("usedPercent"),
        state: oneOf(d.state, STATES, "state"),
        pools,
        blockReason: blockReason(d.blockReason),
    }
}
