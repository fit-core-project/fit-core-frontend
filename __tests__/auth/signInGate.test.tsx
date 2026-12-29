import { readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { act } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AuthProvider, { ProtectedContent } from "@/components/AuthProvider"
import { markManualLogout, needsSignIn } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { installDom, mount, render, resetServer, sent, session, settle, text, TOKEN, unmount } from "../flow-harness"
import { publicCalls, resetEntry, signedIn, signedOut } from "./entryHarness"

/* The sign-in gate as app/layout.tsx puts it together, with the real store. Only the router is replaced. */

const nav = vi.hoisted(() => ({ path: "/", push: vi.fn(), replace: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => nav.path }))
vi.mock("sonner", () => ({ toast }))

const APP = join(__dirname, "../../app")
const RETURN = "fitcore_auth_return_to"
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const EXPIRED = `${encode({ alg: "none" })}.${encode({ sub: "me@example.invalid", auth: "ROLE_USER", exp: 1_700_000_000 })}.sig`

const page = (
    <AuthProvider>
        <ProtectedContent>PRIVATE</ProtectedContent>
    </AuthProvider>
)
async function open(address: string) {
    resetEntry(address)
    nav.path = new URL(address, "https://app.example.invalid").pathname
    await mount(page)
}
const goesTo = () => nav.replace.mock.calls.map(([path]) => path)

beforeAll(installDom)
beforeEach(() => {
    resetServer()
    signedOut()
    vi.clearAllMocks()
})
afterEach(async () => {
    // The gate decides with what this browser knows. It asks nobody, and nobody's data is loaded behind it.
    expect([sent, publicCalls]).toEqual([[], []])
    await unmount()
    vi.unstubAllEnvs()
})

/** Every route this app really has, as an address. */
const routes = readdirSync(APP, { recursive: true, encoding: "utf8" })
    .filter((file) => file.split(sep).at(-1) === "page.tsx")
    .map((file) => `/${relative(APP, join(APP, file, "..")).split(sep).filter((part) => !part.startsWith("(")).join("/")}`)
    .map((path) => path.replace(/\[[^\]]+\]/g, "any"))

it("opens these pages without a login and no other one", () => {
    expect(routes.length).toBeGreaterThan(30)
    expect(routes.filter((path) => !needsSignIn(path)).sort()).toEqual([
        "/delegation/accept",
        "/invite",
        "/login",
        "/oauth2/redirect",
        "/password-reset",
        "/privacy",
        "/signup",
        "/terms",
    ])
})

describe("without a login", () => {
    it.each([
        // Home without a way back: an administrator starts at /admin after the login, not here.
        ["/", "/login", undefined],
        ["/my", "/login?next=%2Fmy", "/my"],
        ["/nutrition?tab=meal", "/login?next=%2Fnutrition%3Ftab%3Dmeal", "/nutrition?tab=meal"],
        ["/trainer/members", "/login?next=%2Ftrainer%2Fmembers", "/trainer/members"],
        ["/a-page-from-next-year", "/login?next=%2Fa-page-from-next-year", "/a-page-from-next-year"],
        ["/invitation", "/login?next=%2Finvitation", "/invitation"],
    ])("%s shows nothing and leads to the login once", async (address, login, returnPath) => {
        await open(address)
        expect([text(), goesTo(), session.get(RETURN)]).toEqual(["", [login], returnPath])
    })

    it.each(["/login", "/signup", "/password-reset", "/invite", "/terms", "/privacy", "/oauth2/redirect"])("%s stays open", async (address) => {
        await open(address)
        expect([text(), goesTo(), session.has(RETURN)]).toEqual(["PRIVATE", [], false])
    })

    it("waits until it is known whether there is a login", async () => {
        useAuthStore.setState({ isLoading: true })
        await open("/my")
        expect([text(), goesTo()]).toEqual(["", []])
        await act(async () => useAuthStore.setState({ isLoading: false }))
        await settle()
        expect([text(), goesTo()]).toEqual(["", ["/login?next=%2Fmy"]])
    })

    it("does not lead back to the page of a deliberate logout", async () => {
        signedIn()
        await open("/my")
        expect(text()).toBe("PRIVATE")
        markManualLogout()
        await act(async () => useAuthStore.setState({ token: null, user: null }))
        await settle()
        expect([text(), goesTo(), session.has(RETURN)]).toEqual(["", ["/login"], false])
    })
})

describe("with a login", () => {
    it.each(["/", "/my", "/trainer/members", "/invite", "/a-page-from-next-year"])("%s opens", async (address) => {
        signedIn()
        await open(address)
        expect([text(), goesTo(), useAuthStore.getState().token]).toEqual(["PRIVATE", [], TOKEN])
    })

    it("closes at once when the login is gone", async () => {
        signedIn()
        await open("/")
        await act(async () => useAuthStore.setState({ token: null, user: null }))
        expect(text()).toBe("")
        await settle()
        expect(goesTo()).toEqual(["/login"])
    })
})

describe("with a login that has ended", () => {
    it("leaves a private page for the login, and says so", async () => {
        signedIn("accepted", EXPIRED)
        await open("/my")
        expect([text(), goesTo()[0], useAuthStore.getState().token]).toEqual(["", "/login?next=%2Fmy", null])
        expect(toast.error).toHaveBeenCalledWith("로그인이 만료됐어요", expect.anything())
    })

    it.each(["/invite", "/signup", "/password-reset"])("keeps %s open, because leaving would lose what was opened there", async (address) => {
        signedIn("accepted", EXPIRED)
        await open(address)
        await render(page)
        expect([text(), goesTo(), session.has(RETURN)]).toEqual(["PRIVATE", [], false])
        expect(useAuthStore.getState().token).toBeNull()
    })

    it("leaves the workout player alone, which still holds what was not saved", async () => {
        signedIn("accepted", EXPIRED)
        await open("/ai_routine/player")
        expect([text(), goesTo(), useAuthStore.getState().token]).toEqual(["PRIVATE", [], EXPIRED])
    })
})
