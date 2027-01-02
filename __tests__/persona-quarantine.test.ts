import { existsSync, readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { AxiosHeaders, type InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ACCOUNT_CUTOVER_KEY } from "@/utils/accountCutover"
import { A, AUTH_KEY, finish, openBrowser, pass, tokenFor, uidOf } from "./auth/sessionHarness"

/*
 * A tab that an older version had opened a test role in, loaded by this one. The saved login next to it is the real account's.
 * Only the network is fake; all accounts and tokens are synthetic.
 */

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const KEY = "fitcore_persona"
const ROLE = "11111111-aaaa-4aaa-8aaa-000000000001"
const DRAFT = `fitcore_persona_data:${ROLE}:fitcore_active_workout`

let browser: ReturnType<typeof openBrowser>
let sent: InternalAxiosRequestConfig[]
let went: ReturnType<typeof vi.fn>

/** What the older version wrote for an open role. */
const openRole = () =>
    JSON.stringify({
        id: "entry", persona: "MEMBER_1", userId: ROLE, token: tokenFor(ROLE), expiresAt: Date.now() + 900_000, owner: `uid:${A}`, resetMark: null,
    })

/** One page load in this tab. */
async function load() {
    const tab = await browser.openTab()
    const page = await import("@/lib/persona/page")
    const storage = await import("@/lib/persona/storage")
    const trainer = await import("@/app/trainer/session")
    const http = await import("@/lib/axios/AxiosController")
    http.default.defaults.adapter = async (config) => {
        sent.push(config)
        return { data: "ok", status: 200, statusText: "", headers: new AxiosHeaders(), config }
    }
    return { ...tab, ...page, ...storage, ...trainer, api: http.default, redirectToLogin: http.redirectToLogin }
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    browser = openBrowser()
    sent = []
    went = vi.fn()
    Object.assign(browser.location, { replace: went })
    browser.local.setItem(ACCOUNT_CUTOVER_KEY, "done")
    browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: tokenFor(A), user: null, renewable: true }, version: 0 }))
    browser.local.setItem("fitcore_active_workout", "REAL WORKOUT")
    browser.server.plantCookie(A)
    browser.tab.setItem(DRAFT, "ROLE WORKOUT")
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

const shared = () => JSON.stringify([...browser.local.data])

describe("a tab with the record of an old test role", () => {
    it.each<[string, () => string]>([
        ["an open role", openRole],
        ["a role that had ended", () => '{"ended":"left"}'],
        ["a record that is cut off", () => '{"persona":"MEMBER_1"'],
        ["an empty record", () => ""],
    ])("sends nothing and has no login: %s", async (_name, record) => {
        browser.tab.setItem(KEY, record())
        const before = shared()
        const page = await load()
        expect([page.isPersonaPage(), page.login().token, page.readStoredLogin().token, page.readRequestAccountId()]).toEqual([true, null, null, null])
        for (const request of [
            () => page.api.get("/api/trainer/me"),
            () => page.api.post("/api/workouts", { title: "ROLE WORKOUT" }),
            () => page.api.put("/api/profile/me", {}),
            () => page.api.delete("/api/diet-logs/1"),
            () => page.api.post("/api/ai/parse-diet", {}),
        ]) {
            await expect(finish(request())).rejects.toMatchObject({ code: "ERR_NETWORK" })
        }
        await expect(finish(page.tokenForRequest())).rejects.toMatchObject({ name: "SessionUnavailableError" })
        expect([sent, browser.server.calls, shared()]).toEqual([[], [], before])
    })

    it("loses the token of the role at once, and stays quarantined however often it is loaded", async () => {
        browser.tab.setItem(KEY, openRole())
        for (let round = 0; round < 3; round++) {
            expect((await load()).getPersonaPage()).toEqual({ mode: "ended" })
            expect(browser.tab.getItem(KEY)).toBe('{"ended":"retired"}')
        }
        expect([went.mock.calls, browser.location.assign.mock.calls]).toEqual([[], []])
    })

    it("neither ends, renews nor replaces the real login, and reads and keeps nothing on the device", async () => {
        browser.tab.setItem(KEY, openRole())
        const before = shared()
        const { cookie } = browser.page
        const page = await load()
        page.keepSession()()
        page.requestLogout()
        page.login().logout()
        page.login().logout({ withdrawn: true })
        page.login().clearToken()
        page.redirectToLogin("/my")
        expect(() => page.login().setToken(tokenFor(A))).toThrow()
        expect(await finish(page.signInWithCode(browser.server.code(A), () => true))).toBe("failed")
        expect([await page.renewSession(tokenFor(A)), await page.renewAfterRefusal(tokenFor(A))]).toEqual(["changed", "changed"])
        for (const storage of [page.accountStorage(), page.tabStorage()]) {
            expect([storage.getItem("fitcore_active_workout"), storage.length]).toEqual([null, 0])
            storage.setItem("late", "answer")
            storage.removeItem("fitcore_active_workout")
            storage.clear()
        }
        await pass(60_000)
        expect([shared(), browser.page.cookie, browser.server.calls, browser.tab.getItem("late")]).toEqual([before, cookie, [], null])
    })

    it("goes on as the real account only after the button, without deleting or taking over what the role left", async () => {
        browser.tab.setItem(KEY, openRole())
        const before = shared()
        const page = await load()
        page.returnToOwner()
        expect([went.mock.calls, browser.tab.getItem(KEY), browser.tab.getItem(DRAFT), shared()]).toEqual([[["/"]], null, "ROLE WORKOUT", before])

        const next = await load()
        expect([next.isPersonaPage(), uidOf(next.login().token)]).toEqual([false, A])
        expect(next.accountStorage().getItem("fitcore_active_workout")).toBe("REAL WORKOUT")
        expect(sent).toEqual([])
        await finish(next.api.get("/api/trainer/me"))
        expect(sent.map(({ url, headers }) => [url, uidOf(String(headers.Authorization).slice(7)), headers.has("X-FitCore-Sandbox")])).toEqual([["/api/trainer/me", A, false]])
    })
})

describe("a page that the browser brings back", () => {
    it.each([
        ["of the real account, in a tab that has a record by now", false, true],
        ["of the quarantine, after it was left", true, false],
    ])("loads again: %s", async (_name, before, now) => {
        if (before) browser.tab.setItem(KEY, openRole())
        const page = await load()
        const stop = page.watchPersona()
        browser.window.emit("pageshow", { persisted: true })
        expect(browser.location.reload).not.toHaveBeenCalled()
        if (now) browser.tab.setItem(KEY, openRole())
        else browser.tab.removeItem(KEY)
        browser.window.emit("pageshow", { persisted: true })
        expect(browser.location.reload).toHaveBeenCalledTimes(1)
        stop()
    })
})

describe("the removed screens", () => {
    const ROOT = resolve(__dirname, "..")
    const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8")

    it("leave no route, and no code that could ask for a role", () => {
        expect(existsSync(resolve(ROOT, "app/admin/sandbox"))).toBe(false)
        const files = ["app", "components", "lib", "store", "hooks", "utils"].flatMap((dir) =>
            readdirSync(resolve(ROOT, dir), { recursive: true, encoding: "utf8" })
                .filter((name) => /\.tsx?$/.test(name))
                .map((name) => `${dir}/${name}`),
        )
        expect(files.length).toBeGreaterThan(100)
        for (const file of files) expect([file, /v1\/admin\/sandbox|X-FitCore-Sandbox|app\/admin\/sandbox/i.test(read(file))]).toEqual([file, false])
    })

    it("have no entry among the accounts and no banner in the layouts", () => {
        for (const file of ["app/admin/accounts/page.tsx", "app/layout.tsx", "app/global-error.tsx"]) {
            expect([file, /SandboxEntry|PersonaBanner|sandbox/i.test(read(file))]).toEqual([file, false])
        }
    })

    it("are no area of their own any more", async () => {
        const { isAccountManagement, isTrainerArea } = await import("@/app/trainer/flag")
        expect([isAccountManagement("/admin/sandbox"), isTrainerArea("/admin/sandbox")]).toEqual([false, false])
        expect([isAccountManagement("/admin/accounts"), isTrainerArea("/admin/accounts")]).toEqual([true, true])
    })
})
