import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ACCOUNT_CUTOVER_KEY, runAccountCutover } from "@/utils/accountCutover"
import { ACCOUNT_OWNER_KEY, DEMO_OWNER_FLAG_KEY, DEMO_SET_ASIDE_KEY, UNCONFIRMED_WORKOUT_KEY } from "@/utils/accountScopedStorage"
import { LEGACY_ONBOARDING_DONE_KEY, onboardingFlagKey } from "@/lib/api/profile/onboardingFlag"
import { SUPPLEMENT_CHAT_STORAGE_KEY } from "@/utils/supplementChatStorage"
import { OAUTH_INTENT_KEY, rememberOAuthIntent, resolveOAuthCallback } from "@/utils/oauthIntent"
import { CLEAR_ROLE_COOKIE, peekReturnPath, rememberReturnPath, RETURN_PATH_STORAGE_KEY } from "@/lib/axios/authRedirect"
import { PENDING_KEY, readPending } from "@/app/my/profile/ownerLink/ownerLinkFlow"

/* One browser: every tab shares `local`, each tab has its own session. The stores and helpers are the real ones. */

class MemoryStorage {
    map = new Map<string, string>()
    writes = 0
    /** Keys that cannot be written or removed. */
    stuck = new Set<string>()
    get length() {
        return this.map.size
    }
    key(index: number) {
        return [...this.map.keys()][index] ?? null
    }
    getItem(key: string) {
        return this.map.get(key) ?? null
    }
    setItem(key: string, value: string) {
        if (this.stuck.has(key)) throw new Error("quota")
        this.writes += 1
        this.map.set(key, value)
    }
    removeItem(key: string) {
        if (this.stuck.has(key)) throw new Error("denied")
        this.writes += 1
        this.map.delete(key)
    }
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (sub: string, extra: object = {}) =>
    `${encode({ alg: "none" })}.${encode({ sub, auth: "ROLE_USER", exp: Math.floor(Date.now() / 1000) + 3600, ...extra })}.sig`

const EMAIL = "same@example.invalid"
const OLD_TOKEN = token(EMAIL, { auth: "ROLE_ADMIN", iat: 1 })
const NEW_ID = "c61804b4-891f-4db7-abae-b47c25362be5"
const NEW_TOKEN = token(EMAIL, { iat: 2, uid: NEW_ID })
const savedLogin = (value: string) => JSON.stringify({ state: { token: value, user: null }, version: 0 })

let local: MemoryStorage
let cookies: string[]

function openTab(session = new MemoryStorage()) {
    const page = {
        localStorage: local,
        sessionStorage: session,
        location: { search: "", pathname: "/", href: "" },
        addEventListener: () => {},
        removeEventListener: () => {},
    }
    vi.stubGlobal("window", page)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", session)
    return session
}

/** What store/authStore does on a page load once the cutover is wired in front of it. */
async function loadPage(session?: MemoryStorage) {
    const tab = openTab(session)
    const result = runAccountCutover()
    vi.resetModules()
    const { useAuthStore } = await import("@/store/authStore")
    return { tab, result, auth: useAuthStore }
}

/** A workout, demo data, flags and markers of an account from before the cutover. */
function fillOldDevice() {
    openTab()
    local.setItem("fitcore_demo_mode", "true")
    local.setItem("fitcore_demo_profile", "{}")
    local.setItem("fitcore_demo_workouts", "[]")
    const old: Record<string, string> = {
        "auth-storage": savedLogin(OLD_TOKEN),
        [ACCOUNT_OWNER_KEY]: EMAIL,
        [DEMO_OWNER_FLAG_KEY]: "true",
        [DEMO_SET_ASIDE_KEY]: JSON.stringify({ owner: EMAIL, items: { fitcore_active_routine: "{}" } }),
        [UNCONFIRMED_WORKOUT_KEY]: "{}",
        [LEGACY_ONBOARDING_DONE_KEY]: "1",
        [onboardingFlagKey(EMAIL)]: "1",
        fitcore_routine_final_id: "old-final",
        fitcore_player_progress: "{}",
        fitcore_doms_data: "[]",
        fitcore_program_context: "{}",
        fitcore_unavailable_equipment: "[]",
        fitcore_failed_workout_save: JSON.stringify({ ownerSub: EMAIL }),
        // Not written by the current version.
        fitcore_access_token: "obsolete",
        fitcore_trainer_consent: "obsolete",
        "fit-core-mock": "obsolete",
    }
    Object.entries(old).forEach(([key, value]) => local.setItem(key, value))
}

function oldSession() {
    const session = new MemoryStorage()
    session.setItem(SUPPLEMENT_CHAT_STORAGE_KEY, "[]")
    session.setItem(OAUTH_INTENT_KEY, "link")
    session.setItem(RETURN_PATH_STORAGE_KEY, "/admin")
    session.setItem("fitcore_manual_logout", "1")
    session.setItem(PENDING_KEY, JSON.stringify({ accountId: EMAIL, ticket: "old", provider: "kakao" }))
    return session
}

const UNRELATED = { "other-app": "1", token: "another app", fitcorex: "1", my_fitcore_note: "1", "__msw-cookie-store__": "[]" }

beforeEach(() => {
    local = new MemoryStorage()
    cookies = []
    vi.stubGlobal("document", {
        set cookie(value: string) {
            cookies.push(value)
        },
    })
})
afterEach(() => vi.unstubAllGlobals())

describe("first load after the cutover", () => {
    it("removes every old key and keeps unrelated ones and the device settings", () => {
        fillOldDevice()
        const settings = JSON.stringify({ state: { weightUnit: "lbs" }, version: 0 })
        local.setItem("fitcore-settings", settings)
        const session = oldSession()
        for (const [key, value] of Object.entries(UNRELATED)) {
            local.setItem(key, value)
            session.setItem(key, value)
        }
        openTab(session)

        expect(runAccountCutover()).toBe("reset")

        expect(Object.fromEntries(local.map)).toEqual({ ...UNRELATED, "fitcore-settings": settings, [ACCOUNT_CUTOVER_KEY]: "done" })
        expect(Object.fromEntries(session.map)).toEqual({ ...UNRELATED, [ACCOUNT_CUTOVER_KEY]: "done" })
        expect(cookies).toEqual([CLEAR_ROLE_COOKIE])
    })

    it("does not resume the old login", async () => {
        fillOldDevice()
        const { auth } = await loadPage(oldSession())
        expect(auth.getState()).toMatchObject({ token: null, user: null })
        // Only the removal: the old admin role is not written back.
        expect(cookies).toEqual([CLEAR_ROLE_COOKIE])
    })

    it("gives a new account with the same email none of the old data", async () => {
        fillOldDevice()
        const { auth } = await loadPage(oldSession())
        auth.getState().setToken(NEW_TOKEN)

        expect(local.getItem(ACCOUNT_OWNER_KEY)).toBe(NEW_ID)
        expect(auth.getState().user).toMatchObject({ email: EMAIL, role: "ROLE_USER" })
        expect([...local.map.keys()].sort()).toEqual(["auth-storage", ACCOUNT_OWNER_KEY, ACCOUNT_CUTOVER_KEY].sort())
    })

    it("accepts a login that comes back to a tab from before the cutover", async () => {
        fillOldDevice()
        const session = new MemoryStorage()
        session.setItem(OAUTH_INTENT_KEY, "login")
        const { auth } = await loadPage(session)
        const callback = { token: NEW_TOKEN, mode: null, error: null, currentToken: auth.getState().token }
        expect(resolveOAuthCallback(callback)).toBe("login")
    })
})

describe("later loads", () => {
    it("changes nothing the second time", () => {
        fillOldDevice()
        const session = openTab(oldSession())
        runAccountCutover()
        const before = [local.writes, session.writes, cookies.length]
        expect(runAccountCutover()).toBe("current")
        expect([local.writes, session.writes, cookies.length]).toEqual(before)
    })

    it("keeps the login intent, return path and owner link while the tab is at the provider", async () => {
        fillOldDevice()
        const { tab, auth } = await loadPage()
        rememberOAuthIntent("login")
        rememberReturnPath("/nutrition")
        auth.getState().setToken(NEW_TOKEN)
        tab.setItem(PENDING_KEY, JSON.stringify({ accountId: EMAIL, ticket: "a".repeat(64), provider: "google" }))

        const back = await loadPage(tab)

        expect(back.result).toBe("current")
        expect(back.auth.getState().token).toBe(NEW_TOKEN)
        expect(tab.getItem(OAUTH_INTENT_KEY)).toBe("login")
        expect(peekReturnPath()).toBe("/nutrition")
        expect(readPending()).toEqual({ accountId: EMAIL, ticket: "a".repeat(64), provider: "google" })
    })

    it("keeps a new login when another tab opens, even one that still holds old tab data", async () => {
        fillOldDevice()
        const first = await loadPage()
        first.auth.getState().setToken(NEW_TOKEN)
        local.setItem("fitcore_active_routine", "new workout")
        cookies.length = 0

        for (const session of [new MemoryStorage(), oldSession()]) {
            const next = await loadPage(session)
            expect(next.result).toBe("current")
            expect(next.auth.getState().token).toBe(NEW_TOKEN)
            expect(local.getItem("fitcore_active_routine")).toBe("new workout")
            expect([...session.map.keys()]).toEqual([ACCOUNT_CUTOVER_KEY])
        }
        expect(cookies).not.toContain(CLEAR_ROLE_COOKIE)
    })
})

describe("storage that fails", () => {
    it("tries again on the next load when an old key could not be removed", () => {
        fillOldDevice()
        local.stuck.add("fitcore_doms_data")
        const session = openTab(oldSession())

        expect(runAccountCutover()).toBe("incomplete")
        expect(local.getItem("auth-storage")).toBeNull()
        expect(session.length).toBe(0)
        expect(local.getItem(ACCOUNT_CUTOVER_KEY)).toBeNull()

        local.stuck.clear()
        expect(runAccountCutover()).toBe("reset")
        expect([...local.map.keys()]).toEqual([ACCOUNT_CUTOVER_KEY])
    })

    it("keeps a new login in this tab when the device marker could not be saved", async () => {
        fillOldDevice()
        local.stuck.add(ACCOUNT_CUTOVER_KEY)
        const { tab, auth } = await loadPage()
        auth.getState().setToken(NEW_TOKEN)

        local.stuck.clear()
        const back = await loadPage(tab)
        expect(back.auth.getState().token).toBe(NEW_TOKEN)
        expect(local.getItem(ACCOUNT_CUTOVER_KEY)).toBe("done")
    })

    it("does not mark the tab while the device cannot be reached, so old data is still removed later", () => {
        fillOldDevice()
        const session = oldSession()
        vi.stubGlobal("window", {
            get localStorage(): Storage {
                throw new Error("blocked")
            },
            sessionStorage: session,
        })
        expect(runAccountCutover()).toBe("incomplete")
        expect(session.length).toBe(0)

        openTab(session)
        expect(runAccountCutover()).toBe("reset")
        expect(local.getItem("auth-storage")).toBeNull()
    })

    it("still resets the device when sessionStorage is blocked", () => {
        fillOldDevice()
        vi.stubGlobal("window", {
            localStorage: local,
            get sessionStorage(): Storage {
                throw new Error("blocked")
            },
        })
        expect(runAccountCutover()).toBe("reset")
        expect([...local.map.keys()]).toEqual([ACCOUNT_CUTOVER_KEY])
    })

    it("does nothing on the server", () => {
        vi.stubGlobal("window", undefined)
        expect(runAccountCutover()).toBe("incomplete")
        expect(cookies).toEqual([])
    })
})
