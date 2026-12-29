/**
 * What the PT screen may send, per role. Only types are imported, so _lib can import this file without a cycle.
 * The server closes a persona on any 403, so a role is never allowed to ask for what only the other one may do.
 */
import type { Persona } from "../_lib/sandboxContract"

/** The server compares ids with exactly this pattern. */
const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
const DATE = "\\d{4}-\\d{2}-\\d{2}"
const PAGE = "(?:0|[1-9]\\d{0,3})"

const LINK = `/api/trainer/pt/links/${ID}`
const SHARES = "/api/trainer/shares"

type Route = readonly [method: string, path: RegExp]

/** Whole-path match, query included: an id cannot add a segment, and a query cannot add a parameter. */
const route = (method: string, path: string): Route => [method, new RegExp(`^${path}$`)]

const COMMON: Route[] = [
    route("GET", "/api/trainer/links"),
    route("GET", `${LINK}/appointments\\?from=${DATE}&to=${DATE}`),
    route("POST", `${LINK}/appointments/${ID}/cancel`),
    route("GET", `${LINK}/sessions/summary`),
]

const TRAINER: Route[] = [
    ...COMMON,
    route("POST", `${LINK}/appointments`),
    route("POST", `${LINK}/sessions/grants`),
    route("POST", `${LINK}/sessions/appointments/${ID}/outcome`),
    route("GET", `${SHARES}/received/${ID}`),
    route("GET", `${SHARES}/received/${ID}/${ID}`),
]

const MEMBER: Route[] = [
    ...COMMON,
    route("POST", `${LINK}/appointments/${ID}/(?:accept|decline)`),
    route("GET", "/api/trainer/privacy/consents"),
    route("PUT", "/api/trainer/privacy/consents/SENSITIVE"),
    route("GET", `${SHARES}/links/${ID}/consent`),
    route("PUT", `${SHARES}/links/${ID}/consent`),
    route("DELETE", `${SHARES}/links/${ID}/consent`),
    route("GET", `${SHARES}/links/${ID}`),
    route("POST", `${SHARES}/preview`),
    route("POST", SHARES),
    route("DELETE", `${SHARES}/${ID}`),
    route("GET", `/api/workouts/recent\\?page=${PAGE}&size=10`),
    route("GET", `/api/diet-logs/summary\\?date=${DATE}`),
    route("GET", "/api/exercises/catalog"),
    route("POST", "/api/workouts"),
    route("POST", "/api/diet-logs"),
]

const ALLOWED = new Map<Persona, Route[]>([
    ["TRAINER", TRAINER],
    ["MEMBER_1", MEMBER],
    ["MEMBER_2", MEMBER],
    ["MEMBER_3", MEMBER],
    ["MEMBER_4", MEMBER],
    ["MEMBER_5", MEMBER],
    ["MEMBER_6", MEMBER],
    ["MEMBER_7", MEMBER],
    ["MEMBER_8", MEMBER],
    ["MEMBER_9", MEMBER],
    ["MEMBER_10", MEMBER],
])

export function permits(method: string, path: string, persona: Persona): boolean {
    return ALLOWED.get(persona)?.some(([allowed, pattern]) => allowed === method && pattern.test(path)) ?? false
}
