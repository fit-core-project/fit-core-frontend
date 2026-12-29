/**
 * The weight requests of this screen, per role. Only types are imported, so _lib can import this file without a cycle.
 * Equipment, analytics and a member's own lists are not here, because nothing on this screen asks for them.
 */
import type { Persona } from "../_lib/sandboxContract"

/** The server takes the id of the link where its paths name a member (WEIGHT-links.md). It ends with the connection. */
const LINK_ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
/** A catalog number, or a name such as barbell_bench_press in an older record. */
const EXERCISE_ID = "[A-Za-z0-9_-]{1,64}"

export const WEIGHT_PATHS = {
    recommend: "/api/weight/recommend",
    feedback: "/api/weight/feedback",
    sharing: "/api/weight/sharing",
    memberFeedback: (linkId: string) => `/api/weight/members/${linkId}/feedback`,
    constraints: (linkId: string) => `/api/weight/members/${linkId}/prescriptions`,
    constraint: (linkId: string, exerciseId: string) => `/api/weight/members/${linkId}/prescriptions/${exerciseId}`,
}

type Route = readonly [method: string, path: RegExp]

/** Whole-path match: an id cannot add a segment, a query or another host. */
const route = (method: string, path: string): Route => [method, new RegExp(`^${path}$`)]

const MEMBER: Route[] = [
    route("POST", WEIGHT_PATHS.recommend),
    route("POST", WEIGHT_PATHS.feedback),
    route("GET", WEIGHT_PATHS.sharing),
    route("PUT", WEIGHT_PATHS.sharing),
]

const TRAINER: Route[] = [
    route("GET", WEIGHT_PATHS.memberFeedback(LINK_ID)),
    route("GET", WEIGHT_PATHS.constraints(LINK_ID)),
    route("PUT", WEIGHT_PATHS.constraint(LINK_ID, EXERCISE_ID)),
    route("DELETE", WEIGHT_PATHS.constraint(LINK_ID, EXERCISE_ID)),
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

/** An exercise id in the only shape that `permits` lets out. */
export const isExerciseId = (value: string): boolean => new RegExp(`^${EXERCISE_ID}$`).test(value)

export function permits(method: string, path: string, persona: Persona): boolean {
    return ALLOWED.get(persona)?.some(([allowed, pattern]) => allowed === method && pattern.test(path)) ?? false
}
