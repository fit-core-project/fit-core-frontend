import { afterEach, describe, expect, it, vi } from "vitest"
import * as demoMode from "@/utils/demoMode"
import { installLegacyDemoSession, removeSession } from "../fixtures/legacyDemoSession"

afterEach(() => {
    vi.unstubAllEnvs()
    removeSession()
})

describe("the removed demo", () => {
    it.each(["true", "false", ""])("cannot be switched back on with the old login flag %j", (flag) => {
        for (const env of ["production", "development"] as const) {
            vi.stubEnv("NEXT_PUBLIC_ENABLE_DEMO_LOGIN", flag)
            vi.stubEnv("NODE_ENV", env)
            expect(demoMode).not.toHaveProperty("seedDemoSession")
            expect(demoMode).not.toHaveProperty("createDemoToken")
        }
    })

    it("offers only detection and cleanup", () => {
        expect(Object.keys(demoMode).sort()).toEqual(["DEMO_MODE_STORAGE_KEY", "clearDemoSession", "isDemoMode"])
    })
})

describe("a session left over from the old demo", () => {
    it("is recognised, and wiped completely by the logout cleanup", () => {
        const { store } = installLegacyDemoSession()
        store.set("fitcore_active_routine", "{}")
        store.set("fitcore_theme", "dark")
        expect(demoMode.isDemoMode()).toBe(true)
        demoMode.clearDemoSession()
        expect(demoMode.isDemoMode()).toBe(false)
        expect([...store.keys()]).toEqual(["fitcore_theme"])
    })

    it("is not assumed on the server", () => {
        expect(demoMode.isDemoMode()).toBe(false)
    })
})
