import { describe, expect, it, vi } from "vitest"
import {
    buildLoginUrl,
    buildRoleCookie,
    cookieMaxAgeFromExp,
    isEntryPath,
    isOnboardingGuardedPath,
    isProtectedPath,
    isPublicPath,
    isUnsavedWorkPath,
    needsSignIn,
    readReturnPathFromSearch,
    sanitizeReturnPath,
} from "@/lib/axios/authRedirect"

describe("isPublicPath", () => {
    it.each(["/login", "/signup", "/password-reset", "/invite", "/delegation/accept", "/oauth2/redirect", "/terms", "/privacy", "/terms/v2"])(
        "%s is public",
        (p) => {
            expect([isPublicPath(p), needsSignIn(p)]).toEqual([true, false])
        },
    )
    // Closed by default, so a new page or a wrong address never opens without a login.
    it.each(["/", "/my", "/workout", "/ai_routine/player", "/admin", "/nutrition", "/loginx", "/invite/x", "/delegation", "/termsheet", "/new-page"])(
        "%s needs a login",
        (p) => {
            expect([isPublicPath(p), needsSignIn(p)]).toEqual([false, true])
        },
    )
})

describe("isEntryPath", () => {
    it("covers the screens before a login, which have no app navigation", () => {
        expect(["/login", "/signup", "/password-reset", "/invite"].every(isEntryPath)).toBe(true)
        expect(["/", "/terms", "/oauth2/redirect", "/my", null].some(isEntryPath)).toBe(false)
    })
})

describe("sanitizeReturnPath", () => {
    it("keeps app paths with query", () => {
        expect(sanitizeReturnPath("/my?tab=stats")).toBe("/my?tab=stats")
        expect(sanitizeReturnPath("/admin/exercises")).toBe("/admin/exercises")
    })
    it.each([null, "", "my", "//evil.com", "/\\evil.com", "https://evil.com/x", "/login", "/login?next=/my", "/oauth2/redirect"])(
        "rejects %s",
        (v) => {
            expect(sanitizeReturnPath(v)).toBeNull()
        },
    )
    it.each(["/signup", "/signup?x=1", "/password-reset", "/signup/x"])("does not return to %s after a login", (v) => {
        expect(sanitizeReturnPath(v)).toBeNull()
    })
    it("remembers the invitation page and never what an invitation link carries", () => {
        const secret = "s".repeat(43)
        for (const link of [`/invite#code=${secret}`, `/invite?code=${secret}`, `/invite?x=1#code=${secret}`]) {
            expect([sanitizeReturnPath(link), buildLoginUrl(link)]).toEqual(["/invite", "/login?next=%2Finvite"])
        }
    })
})

describe("buildLoginUrl / readReturnPathFromSearch", () => {
    it("round-trips the return path", () => {
        const url = buildLoginUrl("/my?tab=stats")
        expect(url).toBe("/login?next=%2Fmy%3Ftab%3Dstats")
        expect(readReturnPathFromSearch(url.slice("/login".length))).toBe("/my?tab=stats")
    })
    it("drops unsafe or root paths", () => {
        expect(buildLoginUrl("//evil.com")).toBe("/login")
        expect(buildLoginUrl("/")).toBe("/login")
        expect(readReturnPathFromSearch("?next=https://evil.com")).toBeNull()
    })
})

describe("role cookie", () => {
    const now = 1_700_000_000_000
    it("computes max-age from exp", () => {
        expect(cookieMaxAgeFromExp(now / 1000 + 3600, now)).toBe(3600)
        expect(cookieMaxAgeFromExp(now / 1000 - 10, now)).toBe(0)
        expect(cookieMaxAgeFromExp(undefined, now)).toBeNull()
    })
    it("is persistent when exp is known", () => {
        expect(buildRoleCookie("ROLE_ADMIN", now / 1000 + 60, now)).toBe(
            "fit-core-role=ROLE_ADMIN; Path=/; SameSite=Lax; Max-Age=60",
        )
        expect(buildRoleCookie("ROLE_USER")).toBe("fit-core-role=ROLE_USER; Path=/; SameSite=Lax")
    })
    it("strips cookie separators from the role", () => {
        expect(buildRoleCookie("ROLE_USER; Path=/x")).toBe("fit-core-role=ROLE_USERPath=/x; Path=/; SameSite=Lax")
    })
})

describe("isUnsavedWorkPath", () => {
    it("covers only the workout player", () => {
        expect(isUnsavedWorkPath("/ai_routine/player")).toBe(true)
        expect(isUnsavedWorkPath("/ai_routine/player/x")).toBe(true)
        expect(isUnsavedWorkPath("/ai_routine")).toBe(false)
        expect(isUnsavedWorkPath("/ai_routine/playerx")).toBe(false)
    })
})

describe("isProtectedPath", () => {
    it("protects the trainer route only while its rollout is enabled", () => {
        try {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "false")
            expect(isProtectedPath("/trainer")).toBe(false)
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
            expect(isProtectedPath("/trainer")).toBe(true)
            expect(isProtectedPath("/trainer/apply")).toBe(true)
            expect(isProtectedPath("/trainerx")).toBe(false)
            for (const path of ["/privacy/trainer", "/privacy/trainer/reports", "/coaching", "/challenge", "/trainer/shares", "/ai-budget", "/admin/ai-budget", "/trainer/members"]) {
                expect(isProtectedPath(path)).toBe(true)
                expect(isPublicPath(path)).toBe(false)
            }
            expect(isPublicPath("/privacy")).toBe(true)
            expect(isPublicPath("/privacy/trainerx")).toBe(true)
        } finally {
            vi.unstubAllEnvs()
        }
    })
    it.each(["/", "/my", "/my/settings", "/workout", "/workout/programs/1", "/ai_routine/player", "/nutrition", "/routine/draft", "/onboarding", "/admin"])(
        "%s requires login",
        (p) => {
            expect(isProtectedPath(p)).toBe(true)
        },
    )
    it.each(["/login", "/signup", "/invite", "/terms", "/privacy", "/oauth2/redirect", "/does-not-exist", "/myx", "/workouts", null])(
        "%s is no known private screen",
        (p) => {
            expect(isProtectedPath(p)).toBe(false)
        },
    )
})

describe("isOnboardingGuardedPath", () => {
    it.each(["/", "/my", "/workout", "/nutrition", "/ai_routine", "/ai_quicklog", "/ai_supplement", "/routine/draft"])("%s is guarded", (p) => {
        expect(isOnboardingGuardedPath(p)).toBe(true)
    })
    it.each(["/onboarding", "/login", "/oauth2/redirect", "/terms", "/privacy", "/ai_routine/player", "/admin", "/does-not-exist", null])(
        "%s is exempt",
        (p) => {
            expect(isOnboardingGuardedPath(p)).toBe(false)
        },
    )
})
