import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildDemoProfile } from "@/utils/demoMode"
import { OAUTH_INTENT_KEY } from "@/utils/oauthIntent"

/* The real callback, login page, profile, auth store and device data. Only the network, router and toasts are fake. */

const { local, session, page, router, toast, http, buttons } = vi.hoisted(() => {
    class MemoryStorage {
        map = new Map<string, string>()
        blocked = false
        getItem(key: string) {
            return this.map.get(key) ?? null
        }
        setItem(key: string, value: string) {
            if (this.blocked) throw new Error("blocked")
            this.map.set(key, value)
        }
        removeItem(key: string) {
            this.map.delete(key)
        }
    }
    const local = new MemoryStorage()
    const session = new MemoryStorage()
    const page = {
        localStorage: local,
        sessionStorage: session,
        location: { search: "", pathname: "/oauth2/redirect", href: "" },
        history: { state: null, replaceState: vi.fn() },
        pageshow: [] as ((event: { persisted: boolean }) => void)[],
        leave: [] as (() => void)[],
        addEventListener: (type: string, run: (event: { persisted: boolean }) => void) => {
            if (type === "pageshow") page.pageshow.push(run)
        },
        removeEventListener: () => {},
    }
    Object.assign(globalThis, { window: page, localStorage: local, sessionStorage: session })
    return {
        local,
        session,
        page,
        router: { replace: vi.fn() },
        toast: { error: vi.fn(), success: vi.fn() },
        http: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
        buttons: new Map<string, { onClick: (provider: string) => unknown; isLinked?: boolean }>(),
    }
})

vi.mock("react", async (original) => ({
    ...(await original<typeof import("react")>()),
    // A static render never runs effects; the callback does its whole work in one.
    useEffect: (run: () => void | (() => void)) => {
        const leave = run()
        if (leave) page.leave.push(leave)
    },
}))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/app/components/RoleMenu", () => ({ default: () => null }))
const owner = vi.hoisted(() => ({ ownerProviders: [] as string[], busy: false, startOwnerLink: vi.fn() }))
vi.mock("@/app/my/profile/ownerLink/OwnerLinkBoundary", () => ({
    default: ({ children }: { children: (options: typeof owner) => unknown }) => children(owner),
}))
vi.mock("@/app/components/SocialButton", () => ({
    default: (props: { provider: string; onClick: (provider: string) => unknown; isLinked?: boolean }) => {
        buttons.set(props.provider, props)
        return null
    },
}))

const { useAuthStore } = await import("@/store/authStore")
const { default: OAuth2RedirectHandler } = await import("@/components/OAuth2RedirectHandler")
const { default: LoginPage } = await import("@/app/login/page")
const { default: Profile } = await import("@/app/my/profile/Profile")

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (sub: string | undefined, extra: object = {}) =>
    `${encode({ alg: "none" })}.${encode({ sub, auth: "ROLE_USER", exp: Math.floor(Date.now() / 1000) + 3600, ...extra })}.sig`

const A = token("subject-a")
const A_AGAIN = token("subject-a", { iat: 2 })
// The same address as A's on another account: an email must never decide.
const B = token("subject-b", { email: "subject-a" })

const click = (provider: string) => buttons.get(provider)!.onClick(provider)
const openLogin = () => void renderToStaticMarkup(createElement(LoginPage))
const openProfile = (linkedProviders: string[] = ["kakao"]) =>
    renderToStaticMarkup(createElement(Profile, { profile: { ...buildDemoProfile("2026-12-29"), linkedProviders }, logout: () => {}, onEdit: () => {} }) as ReactElement)

function callback(query: Record<string, string>) {
    page.location.search = `?${new URLSearchParams(query)}`
    renderToStaticMarkup(createElement(OAuth2RedirectHandler))
}
const device = () => JSON.stringify([...local.map])
const goesTo = () => router.replace.mock.calls.at(-1)?.[0]

async function startLink() {
    openProfile()
    await click("google")
}

beforeEach(() => {
    vi.clearAllMocks()
    http.post.mockReset().mockResolvedValue(undefined)
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://api.example.invalid")
    session.blocked = false
    session.map.clear()
    local.map.clear()
    buttons.clear()
    owner.ownerProviders = []
    owner.busy = false
    owner.startOwnerLink.mockReset()
    page.pageshow = []
    page.leave = []
    page.location.href = ""
    useAuthStore.setState({ token: null, user: null, isLoading: false })
    useAuthStore.getState().setToken(A)
    local.setItem("fitcore_active_routine", JSON.stringify({ routineDraftId: "d1", routineBlocks: [] }))
})

describe("the callback of a link attempt", () => {
    it("connects when the server confirms it for the same account", async () => {
        await startLink()
        callback({ token: A_AGAIN, mode: "link" })
        expect(useAuthStore.getState().token).toBe(A_AGAIN)
        expect(toast.success).toHaveBeenCalledWith("계정을 연결했어요")
        expect(goesTo()).toBe("/my")
    })

    it.each<[string, Record<string, string>]>([
        ["another account without mode (the server session was lost)", { token: B }],
        ["another account with mode=link", { token: B, mode: "link" }],
        ["the same account without mode", { token: A_AGAIN }],
        ["another mode", { token: A_AGAIN, mode: "login" }],
        ["an error without mode", { error: "failed" }],
        ["an error next to a token", { error: "failed", token: A_AGAIN, mode: "link" }],
        ["nothing", {}],
        ["an unreadable token", { token: "broken", mode: "link" }],
        ["a token without a subject", { token: token(undefined), mode: "link" }],
        ["a subject that differs only in case", { token: token("Subject-A"), mode: "link" }],
    ])("keeps the account and its data on %s, also when repeated", async (_name, query) => {
        await startLink()
        const before = device()
        for (let attempt = 1; attempt <= 3; attempt++) {
            callback(query)
            expect([device(), useAuthStore.getState().token]).toEqual([before, A])
            expect([toast.error.mock.calls.length, toast.success.mock.calls.length, goesTo()]).toEqual([attempt, 0, "/my"])
        }
    })

    it("still refuses another account after an earlier attempt succeeded", async () => {
        await startLink()
        callback({ token: A_AGAIN, mode: "link" })
        callback({ token: B })
        expect(useAuthStore.getState().token).toBe(A_AGAIN)
    })

    it.each<[string, Record<string, string>]>([
        ["with mode=link", { token: B, mode: "link" }],
        ["without mode", { token: B }],
    ])("signs nobody in when the account logged out meanwhile (%s)", async (_name, query) => {
        await startLink()
        useAuthStore.getState().logout()
        callback(query)
        expect([useAuthStore.getState().token, goesTo()]).toEqual([null, "/login"])
    })

    it("in another tab: the same account connects, another account is refused", () => {
        callback({ token: A_AGAIN, mode: "link" })
        expect([useAuthStore.getState().token, goesTo()]).toEqual([A_AGAIN, "/my"])
        callback({ token: B })
        callback({ token: B, mode: "link" })
        expect([useAuthStore.getState().token, toast.error.mock.calls.length]).toEqual([A_AGAIN, 2])
    })
})

describe("a normal login", () => {
    it("started on the login page ends an earlier link attempt and may switch accounts", async () => {
        await startLink()
        callback({ token: B })
        openLogin()
        click("naver")
        callback({ token: B })
        expect([useAuthStore.getState().token, goesTo()]).toEqual([B, "/"])
    })

    it("counts once: an old provider page repeated afterwards does not switch accounts", async () => {
        await startLink()
        callback({ token: B })
        useAuthStore.getState().logout()
        openLogin()
        click("kakao")
        callback({ token: A })
        expect([useAuthStore.getState().token, goesTo()]).toEqual([A, "/"])
        callback({ token: B })
        expect([useAuthStore.getState().token, goesTo()]).toEqual([A, "/my"])
    })

    it("is not started by only opening the login page", async () => {
        await startLink()
        openLogin()
        callback({ token: B })
        expect(useAuthStore.getState().token).toBe(A)
    })

    it("works signed out without anything stored in this tab", () => {
        useAuthStore.getState().logout()
        callback({ token: B })
        expect([useAuthStore.getState().token, goesTo()]).toEqual([B, "/"])
    })

    it("that failed goes back to the login page", () => {
        useAuthStore.getState().logout()
        openLogin()
        click("naver")
        callback({ error: "failed" })
        expect([toast.error.mock.calls[0][0], goesTo()]).toEqual(["로그인하지 못했어요", "/login"])
    })
})

describe("starting a link from the profile", () => {
    it("asks the server first, then goes to the provider, and stores no token or account", async () => {
        let confirm = () => {}
        http.post.mockReturnValue(new Promise<void>((resolve) => (confirm = resolve)))
        openProfile()
        const started = click("google")
        expect(page.location.href).toBe("")
        confirm()
        await started
        expect(http.post.mock.calls).toEqual([["/api/v1/auth/set-link-mode"]])
        expect(page.location.href).toBe("https://api.example.invalid/oauth2/authorization/google")
        expect([...session.map]).toEqual([[OAUTH_INTENT_KEY, "link"]])
    })

    it("sends one request however often and wherever it is tapped, until the page comes back", async () => {
        openProfile()
        await Promise.all([click("google"), click("google"), click("naver")])
        await click("google")
        expect(http.post).toHaveBeenCalledTimes(1)
        for (const run of page.pageshow) run({ persisted: false })
        await click("google")
        expect(http.post).toHaveBeenCalledTimes(1)
        for (const run of page.pageshow) run({ persisted: true })
        await click("google")
        expect(http.post).toHaveBeenCalledTimes(2)
    })

    it("stays on the page with a Korean message when the server refuses, and can be tried again", async () => {
        http.post.mockRejectedValueOnce(new Error("503"))
        openProfile()
        await click("google")
        expect([page.location.href, toast.error.mock.calls[0][0]]).toEqual(["", "계정 연결을 시작하지 못했어요"])
        await click("google")
        expect(page.location.href).toContain("/oauth2/authorization/google")
    })

    it("does not start when the browser cannot remember the attempt", async () => {
        session.setItem(OAUTH_INTENT_KEY, "login")
        session.blocked = true
        await startLink()
        expect([http.post.mock.calls.length, page.location.href, toast.error.mock.calls.length]).toEqual([0, "", 1])
    })

    it("does not start in the demo", async () => {
        local.setItem("fitcore_demo_mode", "true")
        await startLink()
        expect([http.post.mock.calls.length, page.location.href, toast.error.mock.calls.length]).toEqual([0, "", 1])
    })

    it("does not pull a user who left the profile to the provider", async () => {
        openProfile()
        const started = click("google")
        for (const leave of page.leave) leave()
        await started
        expect(page.location.href).toBe("")
    })

    it("says who has to confirm and that nothing is merged, and marks what is connected", () => {
        const html = openProfile(["kakao"])
        expect(html).toContain("직접 로그인해 본인 확인")
        expect(html).toContain("자동으로 합쳐지지 않아요")
        expect(["kakao", "naver", "google"].map((provider) => buttons.get(provider)!.isLinked)).toEqual([true, false, false])
    })
})

describe("profile provider routing", () => {
    it.each(["google", "naver"])("sends eligible %s only through the verified owner flow", async (provider) => {
        owner.ownerProviders = [provider]
        openProfile()
        await click(provider)
        expect(owner.startOwnerLink).toHaveBeenCalledWith(provider)
        expect(http.post).not.toHaveBeenCalled()
        expect(page.location.href).toBe("")
    })

    it("never falls back to normal OAuth during discovery or for an already linked login", async () => {
        owner.busy = true
        openProfile()
        await click("google")
        owner.busy = false
        owner.ownerProviders = ["google"]
        openProfile(["kakao", "google"])
        await click("google")
        expect(http.post).not.toHaveBeenCalled()
        expect(owner.startOwnerLink).not.toHaveBeenCalled()
        expect(page.location.href).toBe("")
    })
})
