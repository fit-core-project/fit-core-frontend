import { afterEach, describe, expect, it, vi } from "vitest"
import { jwtDecode } from "jwt-decode"
import { buildDemoProfile, createDemoToken } from "@/utils/demoMode"
import { isDemoLoginEnabled } from "@/utils/demoLoginFlag"

afterEach(() => vi.unstubAllEnvs())

describe("demo accounts", () => {
    it.each(["", "false", "true"])("never grants privileges, even with the old flag %s", (flag) => {
        vi.stubEnv("NEXT_PUBLIC_DEMO_ADMIN", flag)
        expect(jwtDecode(createDemoToken())).toMatchObject({ auth: "ROLE_USER", demo: true })
        expect(buildDemoProfile().roles).toEqual(["ROLE_USER"])
    })
})

describe("demo login flag", () => {
    it.each([
        ["true", "production", true],
        ["false", "development", false],
        [undefined, "production", false],
        ["", "production", false],
        [undefined, "development", true],
        [undefined, "test", true],
    ] as const)("flag=%s env=%s -> %s", (flag, nodeEnv, expected) => {
        // An explicit undefined argument falls back to the deploy environment.
        vi.stubEnv("NEXT_PUBLIC_ENABLE_DEMO_LOGIN", flag)
        expect(isDemoLoginEnabled(flag, nodeEnv)).toBe(expected)
    })
})
