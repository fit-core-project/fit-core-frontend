import { describe, expect, it } from "vitest"
import { PERSONAS, type Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { isRoutineId, permits, ROUTINE_PATHS } from "@/app/admin/sandbox/routines/allow"

const ID = "55555555-5555-5555-5555-555555555555"

describe("permits", () => {
    it.each(PERSONAS)("lets %s make, save and read its own routines", (persona) => {
        expect(permits("POST", ROUTINE_PATHS.generate, persona)).toBe(true)
        expect(permits("POST", ROUTINE_PATHS.finalize(ID), persona)).toBe(true)
        expect(permits("GET", ROUTINE_PATHS.final(ID), persona)).toBe(true)
        for (const page of [0, 1, 20, 9999]) expect(permits("GET", ROUTINE_PATHS.finals(page), persona)).toBe(true)
    })

    it.each([
        ["GET", ROUTINE_PATHS.generate],
        ["PUT", ROUTINE_PATHS.generate],
        ["post", ROUTINE_PATHS.generate],
        ["PATCH", `/api/routines/drafts/${ID}`],
        ["GET", ROUTINE_PATHS.finalize(ID)],
        ["DELETE", ROUTINE_PATHS.final(ID)],
        ["POST", ROUTINE_PATHS.finals(0)],
        ["GET", "/api/routines/finals"],
        ["POST", "/api/routines/drafts/manual"],
    ])("refuses %s %s", (method, path) => {
        expect(PERSONAS.some((persona) => permits(method, path, persona))).toBe(false)
    })

    it.each([
        "/api/routines/finals?page=0&size=1000",
        "/api/routines/finals?page=0&size=20&userId=someone",
        "/api/routines/finals?size=20&page=0",
        "/api/routines/finals?page=-1&size=20",
        "/api/routines/finals?page=01&size=20",
        "/api/routines/finals?page=10000&size=20",
        "/api/routines/finals/",
        `/api/routines/finals/${ID}/`,
        `/api/routines/finals/${ID}?as=owner`,
        `/api/routines/finals/${ID}\n`,
        "/api/routines/finals/..",
        "/api/routines/finals/a%2Fb",
        `/api/routines/finals/${"a".repeat(65)}`,
        `https://evil.example.invalid/api/routines/finals/${ID}`,
        `//evil.example.invalid/api/routines/finals/${ID}`,
        `/v2/api/routines/finals/${ID}`,
    ])("refuses the path %j", (path) => {
        expect(permits("GET", path, "MEMBER_1")).toBe(false)
    })

    it("leaves the shared routes and the paid routes of other screens to whoever owns them", () => {
        for (const path of ["/api/trainer/me", "/api/trainer/ai-budget/me", "/api/users/condition", "/api/profile/me"]) {
            expect(permits("GET", path, "MEMBER_1")).toBe(false)
        }
        for (const path of ["/api/ai/generate-routine", "/api/ai/parse-diet", "/api/routines/generate/again"]) {
            expect(permits("POST", path, "MEMBER_1")).toBe(false)
        }
    })

    it.each(["ADMIN", "MEMBER_0", "MEMBER_11", "MEMBER_01", "member_3", "", "toString", undefined])("refuses the unknown role %j", (persona) => {
        expect(permits("POST", ROUTINE_PATHS.generate, persona as Persona)).toBe(false)
    })
})

it("takes only ids that can go back out", () => {
    for (const value of [ID, "a", "draft_1"]) expect(isRoutineId(value)).toBe(true)
    for (const value of ["", "a/b", "a?b", "a b", "a\n", "a".repeat(65), 1, null, undefined]) expect(isRoutineId(value)).toBe(false)
})
