/**
 * The only file that knows the sandbox endpoints, the header and the answer shapes ("Owner role sandbox: backend
 * contract"). A contract change should stay in here.
 *
 * Only the control calls are in use. The rest belongs to the retired panels: a role now has a token of its own and opens the
 * real screens (lib/persona).
 *
 * - The JWT never changes: the header alone decides who a request acts as, and no header means the real owner.
 * - An applied header is echoed on the response (checked in sandboxTransport.ts). The echo comes after a write has
 *   happened, so before a write GET /api/trainer/me has to answer as the persona too (see isPersonaAnswer).
 */
import { parseMemberBudget, type MemberBudget } from "@/app/ai-budget/contract"
import { ContractError, NEUTRAL_ALIAS, utcInstant } from "@/app/trainer/contract"
import type { Capacity, Membership, MembershipStatus, ParticipationCode } from "@/app/trainer/members/membersApi"
import { isPersonaAnswer, isPersonaSet, PERSONA_LABEL, personaRole, PERSONAS, SANDBOX_HEADER, type Persona } from "@/lib/persona/persona"
import type { ParseDietItem } from "@/utils/quicklogDraft"
import { permits as permitsPt } from "../pt/allow"
import { permits as permitsRoutines } from "../routines/allow"
import { permits as permitsWeight } from "../weight/allow"

export { isPersonaAnswer, PERSONA_LABEL, personaRole, PERSONAS, SANDBOX_HEADER, type Persona }

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

/**
 * Sent as the owner, without the header. `prepare` adds the accounts that are missing and keeps the others as they are.
 * `reset` goes out only after the owner ticked the confirmation.
 */
export const CONTROL = {
    status: { method: "GET", path: "/api/v1/admin/sandbox" },
    prepare: { method: "POST", path: "/api/v1/admin/sandbox" },
    reset: { method: "POST", path: "/api/v1/admin/sandbox/reset", body: { confirmed: true } },
} as const satisfies Record<string, { method: Method; path: string; body?: unknown }>

/** Gives the ten members sample records, once. It has no body, and its answer is not the state of the accounts. */
export const SEED = { method: "POST", path: "/api/v1/admin/sandbox/seed" } as const

/** Existing endpoints, sent with the header. */
export const PATHS = {
    me: "/api/trainer/me",
    budget: "/api/trainer/ai-budget/me",
    parseDiet: "/api/ai/parse-diet",
    link: (linkId: string) => `/api/trainer/links/${linkId}`,
    members: "/api/trainer/members",
    capacity: "/api/trainer/members/capacity",
    code: "/api/trainer/members/code",
    decision: (applicationId: string, decision: "approve" | "reject") => `/api/trainer/members/${applicationId}/${decision}`,
    applications: "/api/trainer/members/applications",
    application: (applicationId: string) => `/api/trainer/members/applications/${applicationId}`,
}

type Route = readonly [Method, string]

const COMMON: Route[] = [
    ["GET", PATHS.me],
    ["GET", PATHS.budget],
    ["POST", PATHS.parseDiet],
    ["DELETE", PATHS.link(":id")],
]

const ALLOWED: Record<ReturnType<typeof personaRole>, Route[]> = {
    TRAINER: [
        ...COMMON,
        ["GET", PATHS.members],
        ["GET", PATHS.capacity],
        ["POST", PATHS.code],
        ["DELETE", PATHS.code],
        ["POST", PATHS.decision(":id", "approve")],
        ["POST", PATHS.decision(":id", "reject")],
    ],
    MEMBER: [...COMMON, ["GET", PATHS.applications], ["POST", PATHS.applications], ["DELETE", PATHS.application(":id")]],
}

/** Whole-path match, so an id cannot add a segment, a query or another host. The PT, routine and weight screens list their own. */
export function isAllowed(persona: Persona, method: Method, path: string): boolean {
    const own = ALLOWED[personaRole(persona)].some(
        ([allowed, pattern]) => allowed === method && new RegExp(`^${pattern.replace(":id", "[A-Za-z0-9_-]{1,64}")}$`).test(path),
    )
    return own || [permitsPt, permitsRoutines, permitsWeight].some((permits) => permits(method, path, persona))
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(`sandbox ${field}`)
    return value as Record<string, unknown>
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(`sandbox ${field}`)
    return value
}

function count(value: unknown, min: number, field: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min) throw new ContractError(`sandbox ${field}`)
    return value
}

const amount = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null)

/**
 * An exemption must belong to the current isolated role. Any other answer, the owner's unlimited one included, is not about the
 * persona and unlocks nothing.
 */
export function parsePersonaBudget(data: unknown, persona?: Persona): MemberBudget {
    const budget = parseMemberBudget(data)
    if (persona && budget.quotaScope === `SANDBOX_${personaRole(persona)}` && budget.unlimited) return budget
    if (budget.quotaScope !== "SANDBOX") throw new ContractError("sandbox quotaScope")
    return budget
}

export interface SandboxState {
    /** False until the server has every account it wants. No role is opened before. */
    ready: boolean
    /** The accounts there are. Some of them while not ready: the others still have to be added with `prepare`. */
    personas: readonly Persona[]
}

export const hasAllMembers = (personas: readonly Persona[]): boolean => personas.length === PERSONAS.length

/**
 * Ready means the trainer with all ten members, or the first three from a server that knows no more. Not ready means nobody,
 * or the first three, which wait for the others. Anything else is not used.
 */
export function parseState(data: unknown): SandboxState {
    const { ready, personas: list } = record(data, "state")
    if (typeof ready !== "boolean" || !Array.isArray(list)) throw new ContractError("sandbox state")
    const accounts = list.map((item) => record(item, "personas[]"))
    const keys: unknown = accounts.map(({ key }) => key)
    if (accounts.length === 0 && !ready) return { ready, personas: [] }
    if (!isPersonaSet(keys) || accounts.some(({ role }, index) => role !== personaRole(keys[index]))) throw new ContractError("sandbox personas")
    if (!ready && hasAllMembers(keys)) throw new ContractError("sandbox personas")
    return { ready, personas: keys }
}

export interface SeedAnswer {
    /** "EXISTS": the sample records were there before, and nothing was changed. */
    status: "CREATED" | "EXISTS"
    /** The day the sample was made for, as yyyy-MM-dd. */
    baseDate: string
}

function isDay(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const day = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)
}

/** Only the known sample for all ten members counts as done. */
export function parseSeed(data: unknown): SeedAnswer {
    const { status, members, baseDate, version } = record(data, "seed")
    if (status !== "CREATED" && status !== "EXISTS") throw new ContractError("sandbox seed status")
    if (members !== PERSONAS.length - 1 || version !== "coach-1") throw new ContractError("sandbox seed")
    if (!isDay(baseDate)) throw new ContractError("sandbox seed baseDate")
    return { status, baseDate }
}

const STATUSES: readonly MembershipStatus[] = ["PENDING", "ACTIVE", "REJECTED", "CANCELED", "RELEASED"]

/* Same rules as members/membersApi.ts, which cannot be imported here: it brings the real account's HTTP client along. */

export function parseMembership(data: unknown): Membership {
    const d = record(data, "membership")
    const status = STATUSES.find((item) => item === d.status)
    if (!status) throw new ContractError("sandbox status")
    return {
        applicationId: text(d.applicationId, "applicationId"),
        status,
        partnerAlias: (typeof d.partnerAlias === "string" && d.partnerAlias.trim()) || NEUTRAL_ALIAS,
        linkId: status === "ACTIVE" ? text(d.linkId, "linkId") : null,
        createdAt: utcInstant(d.createdAt, "sandbox createdAt"),
    }
}

export function parseMemberships(data: unknown): Membership[] {
    if (!Array.isArray(data)) throw new ContractError("sandbox memberships")
    return data.map(parseMembership)
}

/** An answer about someone else must never be shown as this member's approval. */
export const parseDecided =
    (applicationId: string) =>
    (data: unknown): Membership => {
        const updated = parseMembership(data)
        if (updated.applicationId !== applicationId) throw new ContractError("sandbox applicationId")
        return updated
    }

export function parseCapacity(data: unknown): Capacity {
    const d = record(data, "capacity")
    return {
        maxMembers: d.maxMembers === null ? null : count(d.maxMembers, 1, "maxMembers"),
        activeCount: count(d.activeCount, 0, "activeCount"),
        remaining: count(d.remaining, 0, "remaining"),
    }
}

export function parseCode(data: unknown): ParticipationCode {
    const d = record(data, "code")
    return { code: text(d.code, "code"), expiresAt: utcInstant(d.expiresAt, "sandbox expiresAt") }
}

export interface DietItem {
    name: string
    kcal: number | null
    proteinG: number | null
    /** The whole item for a save. Null when one of its values is broken: that must not be stored as a missing one. */
    meal: ParseDietItem | null
}

export interface DietAnswer {
    items: DietItem[]
    /** The AI did not answer and the server used its substitute. Shown, never hidden. */
    fallback: boolean
}

const isMissing = (value: unknown): boolean => value === null || value === undefined
const words = (value: unknown): string | null => (typeof value === "string" ? value : null)

function parseMeal(item: Record<string, unknown>, name: string): ParseDietItem | null {
    const numbers = [item.amount, item.kcal, item.protein_g, item.carbs_g, item.fat_g]
    const texts = [item.unit, item.meal_type, item.time_of_day, item.source]
    if (numbers.some((value) => !isMissing(value) && amount(value) === null)) return null
    if (texts.some((value) => !isMissing(value) && typeof value !== "string")) return null
    return {
        food_name: name,
        amount: amount(item.amount),
        unit: words(item.unit),
        kcal: amount(item.kcal),
        protein_g: amount(item.protein_g),
        carbs_g: amount(item.carbs_g),
        fat_g: amount(item.fat_g),
        meal_type: words(item.meal_type),
        time_of_day: words(item.time_of_day),
        source: (["db", "db_estimate", "ai", "manual"] as const).find((source) => source === item.source) ?? null,
    }
}

export function parseDietAnswer(data: unknown): DietAnswer {
    const d = record(data, "diet")
    if (!Array.isArray(d.items)) throw new ContractError("sandbox items")
    return {
        items: d.items.map((value) => {
            const item = record(value, "items[]")
            const name = text(item.food_name, "food_name")
            return { name, kcal: amount(item.kcal), proteinG: amount(item.protein_g), meal: parseMeal(item, name) }
        }),
        fallback: d.status === "fallback",
    }
}
