/**
 * Every request of the routines screen, and nothing else. Whoever checks a session's requests adds `permits` to that
 * check, so this file imports types only: a runtime import from _lib would make a cycle.
 */
import type { Persona } from "../_lib/sandboxContract"

const ID = "[A-Za-z0-9_-]{1,64}"
const PAGE_SIZE = 20

export const ROUTINE_PATHS = {
    generate: "/api/routines/generate",
    finalize: (draftId: string) => `/api/routines/drafts/${draftId}/finalize`,
    finals: (page: number) => `/api/routines/finals?page=${page}&size=${PAGE_SIZE}`,
    final: (finalId: string) => `/api/routines/finals/${finalId}`,
}

const ROUTES: readonly (readonly [method: string, path: RegExp])[] = [
    ["POST", /^\/api\/routines\/generate$/],
    ["POST", new RegExp(`^/api/routines/drafts/${ID}/finalize$`)],
    ["GET", new RegExp(`^/api/routines/finals\\?page=(?:0|[1-9]\\d{0,3})&size=${PAGE_SIZE}$`)],
    ["GET", new RegExp(`^/api/routines/finals/${ID}$`)],
]

/** Every role makes its own routines. A role that is added later stays refused until it is listed here. */
const ALLOWED: readonly Persona[] = [
    "TRAINER",
    "MEMBER_1",
    "MEMBER_2",
    "MEMBER_3",
    "MEMBER_4",
    "MEMBER_5",
    "MEMBER_6",
    "MEMBER_7",
    "MEMBER_8",
    "MEMBER_9",
    "MEMBER_10",
]

/** An id the server gave us, in the only shape that `permits` lets back out. */
export const isRoutineId = (value: unknown): value is string => typeof value === "string" && new RegExp(`^${ID}$`).test(value)

/** Whole-path match, so an id cannot add a segment, a query or another host. */
export function permits(method: string, path: string, persona: Persona): boolean {
    return ALLOWED.includes(persona) && ROUTES.some(([allowed, pattern]) => allowed === method && pattern.test(path))
}
