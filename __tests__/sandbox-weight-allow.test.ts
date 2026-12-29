import { describe, expect, it } from "vitest"
import { isAllowed, type Method, type Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { isExerciseId, permits } from "@/app/admin/sandbox/weight/allow"

const LINK = "0a1b2c3d-0000-4000-8000-00000000000a"
const OF_MEMBER = `/api/weight/members/${LINK}`

const MEMBER: [Method, string][] = [
    ["POST", "/api/weight/recommend"],
    ["POST", "/api/weight/feedback"],
    ["GET", "/api/weight/sharing"],
    ["PUT", "/api/weight/sharing"],
]
const TRAINER: [Method, string][] = [
    ["GET", `${OF_MEMBER}/feedback`],
    ["GET", `${OF_MEMBER}/prescriptions`],
    ["PUT", `${OF_MEMBER}/prescriptions/17`],
    ["DELETE", `${OF_MEMBER}/prescriptions/barbell_bench_press`],
]
const EVERY_ROUTE = [...MEMBER, ...TRAINER]
const MEMBERS = Array.from({ length: 10 }, (_, index) => `MEMBER_${index + 1}` as Persona)
const EVERYONE: Persona[] = ["TRAINER", ...MEMBERS]
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const

describe("permits", () => {
    it.each(MEMBER)("lets only a member %s %s", (method, path) => {
        for (const persona of MEMBERS) expect([permits(method, path, persona), isAllowed(persona, method, path)]).toEqual([true, true])
        expect([permits(method, path, "TRAINER"), isAllowed("TRAINER", method, path)]).toEqual([false, false])
    })

    it.each(TRAINER)("lets only the trainer %s %s", (method, path) => {
        expect([permits(method, path, "TRAINER"), isAllowed("TRAINER", method, path)]).toEqual([true, true])
        for (const persona of MEMBERS) expect([permits(method, path, persona), isAllowed(persona, method, path)]).toEqual([false, false])
    })

    it("lets no other method through on any of its paths", () => {
        // The last two share one path pattern.
        const known = new Set([...EVERY_ROUTE.map(([method, path]) => `${method} ${path}`), `DELETE ${TRAINER[2][1]}`, `PUT ${TRAINER[3][1]}`])
        for (const [, path] of EVERY_ROUTE) {
            for (const method of [...METHODS, "HEAD", "get", ""]) {
                if (known.has(`${method} ${path}`)) continue
                for (const persona of EVERYONE) expect(permits(method, path, persona), `${method} ${path}`).toBe(false)
            }
        }
    })

    it("matches the whole path, so nothing can be added to an allowed one", () => {
        for (const [method, path] of EVERY_ROUTE) {
            const variants = [
                `${path}/`,
                `${path}/extra`,
                `${path}?userId=1`,
                `${path}#x`,
                `${path}\n`,
                ` ${path}`,
                `/${path}`,
                `https://other.invalid${path}`,
                path.replace("/api/", "/api/../api/"),
            ]
            for (const variant of variants) for (const persona of EVERYONE) expect(isAllowed(persona, method, variant), variant).toBe(false)
        }
    })

    it.each(["", "1", "..", ":id", "*", LINK.toUpperCase(), `${LINK}%2Fx`, `${LINK}/x`])("refuses the link id %j", (id) => {
        for (const [method, path] of TRAINER) expect(isAllowed("TRAINER", method, path.replace(LINK, id))).toBe(false)
    })

    it.each(["", "..", "a/b", "a%2Fb", "a?b", "a b", "가", "a".repeat(65)])("refuses the exercise id %j", (id) => {
        expect(isExerciseId(id)).toBe(false)
        for (const method of ["PUT", "DELETE"] as const) expect(isAllowed("TRAINER", method, `${OF_MEMBER}/prescriptions/${id}`)).toBe(false)
    })

    it.each([
        "/api/weight",
        "/api/weight/",
        "/api/weight/anything",
        "/api/weight/equipment",
        `/api/weight/equipment/${LINK}/select`,
        "/api/weight/analytics",
        "/api/weight/analytics-consent",
        "/api/weight/prescriptions",
        `${OF_MEMBER}/equipment`,
        OF_MEMBER,
    ])("has no route for %s, which this screen does not use", (path) => {
        for (const persona of EVERYONE) for (const method of METHODS) expect(isAllowed(persona, method, path)).toBe(false)
    })

    it.each(["ADMIN", "MEMBER_0", "MEMBER_11", "MEMBER_01", "member_3", "", "toString", undefined])("refuses the unknown role %j", (persona) => {
        expect(EVERY_ROUTE.some(([method, path]) => permits(method, path, persona as Persona))).toBe(false)
    })
})
