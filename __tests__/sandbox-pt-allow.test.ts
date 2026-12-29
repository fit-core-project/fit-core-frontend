import { describe, expect, it } from "vitest"
import type { Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { permits } from "@/app/admin/sandbox/pt/allow"

const L = "0a1b2c3d-0000-4000-8000-00000000000a"
const I = "0a1b2c3d-0000-4000-8000-00000000000b"
const PT = `/api/trainer/pt/links/${L}`
const SHARES = "/api/trainer/shares"

const BOTH: [string, string][] = [
    ["GET", "/api/trainer/links"],
    ["GET", `${PT}/appointments?from=2026-12-29&to=2027-02-08`],
    ["POST", `${PT}/appointments/${I}/cancel`],
    ["GET", `${PT}/sessions/summary`],
]
const TRAINER: [string, string][] = [
    ["POST", `${PT}/appointments`],
    ["POST", `${PT}/sessions/grants`],
    ["POST", `${PT}/sessions/appointments/${I}/outcome`],
    ["GET", `${SHARES}/received/${L}`],
    ["GET", `${SHARES}/received/${L}/${I}`],
]
const MEMBER: [string, string][] = [
    ["POST", `${PT}/appointments/${I}/accept`],
    ["POST", `${PT}/appointments/${I}/decline`],
    ["GET", "/api/trainer/privacy/consents"],
    ["PUT", "/api/trainer/privacy/consents/SENSITIVE"],
    ["GET", `${SHARES}/links/${L}/consent`],
    ["PUT", `${SHARES}/links/${L}/consent`],
    ["DELETE", `${SHARES}/links/${L}/consent`],
    ["GET", `${SHARES}/links/${L}`],
    ["POST", `${SHARES}/preview`],
    ["POST", SHARES],
    ["DELETE", `${SHARES}/${I}`],
    ["GET", "/api/workouts/recent?page=0&size=10"],
    ["GET", "/api/diet-logs/summary?date=2026-12-29"],
    ["GET", "/api/exercises/catalog"],
    ["POST", "/api/workouts"],
    ["POST", "/api/diet-logs"],
]
const MEMBERS = Array.from({ length: 10 }, (_, index) => `MEMBER_${index + 1}` as Persona)
const EVERYONE: Persona[] = ["TRAINER", ...MEMBERS]
const EVERY_ROUTE = [...BOTH, ...TRAINER, ...MEMBER]

describe("permits", () => {
    it.each(BOTH)("lets both roles %s %s", (method, path) => {
        for (const persona of EVERYONE) expect(permits(method, path, persona)).toBe(true)
    })

    it.each(TRAINER)("lets only the trainer %s %s", (method, path) => {
        expect(permits(method, path, "TRAINER")).toBe(true)
        for (const persona of MEMBERS) expect(permits(method, path, persona)).toBe(false)
    })

    it.each(MEMBER)("lets only a member %s %s", (method, path) => {
        for (const persona of MEMBERS) expect(permits(method, path, persona)).toBe(true)
        expect(permits(method, path, "TRAINER")).toBe(false)
    })

    it("lets no other method through on any of its paths", () => {
        for (const path of new Set(EVERY_ROUTE.map(([, item]) => item))) {
            const known = EVERY_ROUTE.filter(([, item]) => item === path).map(([method]) => method)
            for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "get", "post", ""]) {
                if (known.includes(method)) continue
                for (const persona of EVERYONE) expect(permits(method, path, persona), `${method} ${path}`).toBe(false)
            }
        }
    })

    it("matches the whole path, so nothing can be added to an allowed one", () => {
        for (const [method, path] of EVERY_ROUTE) {
            const variants = [
                `${path}/`,
                `${path}/extra`,
                `${path}${path.includes("?") ? "&" : "?"}x=1`,
                `${path}#x`,
                `${path}\n`,
                ` ${path}`,
                `https://other.invalid${path}`,
                `/${path}`,
                path.replace("/api/", "/api/../api/"),
            ]
            for (const variant of variants) {
                for (const persona of EVERYONE) expect(permits(method, variant, persona), variant).toBe(false)
            }
        }
    })

    it.each([
        ["an upper-case id", L.toUpperCase()],
        ["an encoded slash", `${L}%2F${I}`],
        ["a path step", ".."],
        ["a pattern", ":id"],
        ["a number", "1"],
        ["nothing", ""],
    ])("refuses %s in place of an id", (_, id) => {
        for (const [method, path] of EVERY_ROUTE.filter(([, item]) => item.includes(L))) {
            for (const persona of EVERYONE) expect(permits(method, path.replace(L, id), persona)).toBe(false)
        }
    })

    it.each([
        ["PUT", "/api/trainer/privacy/consents/SERVICE"],
        ["PUT", "/api/trainer/privacy/consents/QUALITY"],
        ["DELETE", "/api/trainer/privacy/consents/SENSITIVE"],
        ["POST", `${PT}/appointments/${I}/reschedule`],
        ["POST", `${PT}/sessions/events/${I}/reversal`],
        ["GET", `${PT}/sessions/history?page=0`],
        ["GET", `${PT}/appointments`],
        ["GET", `${PT}/appointments?from=2026-12-29`],
        ["GET", `${PT}/appointments?to=2027-02-08&from=2026-12-29`],
        ["GET", "/api/workouts/recent?page=0&size=1000"],
        ["GET", "/api/workouts/recent?page=-1&size=10"],
        ["GET", "/api/workouts/recent?page=00&size=10"],
        ["GET", "/api/workouts/recent"],
        ["DELETE", `/api/workouts/${I}`],
        ["GET", "/api/workouts/prs"],
        ["GET", "/api/diet-logs/summary?date=today"],
        ["PATCH", `/api/diet-logs/${I}`],
        ["DELETE", `/api/diet-logs/${I}`],
        ["GET", "/api/exercises/1"],
        ["POST", "/api/exercises"],
        ["GET", "/api/trainer/me"],
        ["POST", "/api/trainer/members/code"],
        ["DELETE", `/api/trainer/links/${L}`],
        ["GET", "/api/v1/admin/sandbox"],
        ["POST", "/api/ai/parse-diet"],
    ])("leaves %s %s to others", (method, path) => {
        for (const persona of EVERYONE) expect(permits(method, path, persona)).toBe(false)
    })

    it("refuses a persona it does not know", () => {
        for (const persona of ["ADMIN", "trainer", "MEMBER_0", "MEMBER_11", "MEMBER_01", "", "toString", "__proto__"]) {
            expect(permits("GET", "/api/trainer/links", persona as Persona)).toBe(false)
        }
    })
})
