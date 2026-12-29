import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { rememberOAuthIntent } from "@/utils/oauthIntent"
import type { OwnerLinkOptions } from "@/app/my/profile/ownerLink/OwnerLinkBoundary"
import type { LinkState } from "@/app/my/profile/ownerLink/ownerLinkApi"

/* The real callback, login page, profile, auth store and device data. Only the network, router and toasts are fake. */

const { local, session, page, router, toast, http, buttons } = vi.hoisted(() => {
    class MemoryStorage {
        map = new Map<string, string>()
        blocked = false
        get length() { return this.map.size }
        key(index: number) { return [...this.map.keys()][index] ?? null }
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
        location: { search: "", hash: "", pathname: "/oauth2/redirect", href: "" },
        history: { state: null, replaceState: vi.fn() },
        addEventListener: () => {},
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
        buttons: new Map<string, { onClick: (provider: string) => unknown; isLinked?: boolean; disabled?: boolean }>(),
    }
})

vi.mock("react", async (original) => ({
    ...(await original<typeof import("react")>()),
    // A static render never runs effects; the callback does its whole work in one.
    useEffect: (run: () => void) => void run(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/app/components/RoleMenu", () => ({ default: () => null }))
const owner = vi.hoisted(() => ({ links: [] as OwnerLinkOptions["links"], busy: false, startOwnerLink: vi.fn(), askUnlink: vi.fn() }))
vi.mock("@/app/my/profile/ownerLink/OwnerLinkBoundary", () => ({
    default: ({ children }: { children: (options: OwnerLinkOptions) => unknown }) => children(owner),
}))
vi.mock("@/app/components/SocialButton", () => ({
    default: (props: { provider: string; onClick: (provider: string) => unknown; isLinked?: boolean; disabled?: boolean }) => {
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
const openLogin = () => {
    renderToStaticMarkup(createElement(LoginPage))
}
const PROVIDERS = ["kakao", "naver", "google"] as const
/** The profile's own list says that everything is linked. It may be old, so only the states from the server count. */
const person = { name: "이름", nickname: "별명", email: "synthetic", profileImageUrl: null, linkedProviders: [...PROVIDERS] }
const openProfile = (...states: [kakao: LinkState, naver: LinkState, google: LinkState]) => {
    owner.links = PROVIDERS.map((provider, index) => ({ provider, state: states[index] }))
    return renderToStaticMarkup(createElement(Profile, { profile: person as never, logout: () => {}, onEdit: () => {} }) as ReactElement)
}

function callback(query: Record<string, string>) {
    page.location.search = `?${new URLSearchParams(query)}`
    renderToStaticMarkup(createElement(OAuth2RedirectHandler))
}
const device = () => JSON.stringify([...local.map])
const goesTo = () => router.replace.mock.calls.at(-1)?.[0]

/** What starting a link leaves in this tab; owner-link.test.tsx checks that it does. */
async function startLink() {
    expect(rememberOAuthIntent("link")).toBe(true)
}

beforeEach(() => {
    vi.clearAllMocks()
    http.post.mockReset().mockResolvedValue(undefined)
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://api.example.invalid")
    session.blocked = false
    session.map.clear()
    local.map.clear()
    local.setItem("fitcore_joined_here", "1")
    buttons.clear()
    owner.busy = false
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

describe("signing in again because the login is too old to change links", () => {
    // What goToLogin leaves behind: the way back in this tab, and no `?next=` in the address.
    const openLoginAgain = () => {
        session.setItem("fitcore_auth_return_to", "/my")
        page.location.search = ""
        openLogin()
    }

    it("keeps the login in use until the new one arrives, then returns to the profile", async () => {
        await startLink()
        const before = device()
        openLoginAgain()
        expect([useAuthStore.getState().token, device(), router.replace.mock.calls]).toEqual([A, before, []])
        click("kakao")
        expect(page.location.href).toBe("https://api.example.invalid/oauth2/authorization/kakao")
        callback({ token: A_AGAIN })
        expect([useAuthStore.getState().token, goesTo()]).toEqual([A_AGAIN, "/my"])
        expect(local.getItem("fitcore_active_routine")).not.toBeNull()
    })

    it("keeps the login when signing in again fails", () => {
        openLoginAgain()
        click("kakao")
        callback({ error: "failed" })
        expect(useAuthStore.getState().token).toBe(A)
    })
})

describe("the provider buttons of the profile", () => {
    /** The ordinary link: a server call and a trip to the provider that replaces the login on the way back. */
    const expectNoOrdinaryLink = () => {
        expect(http.post).not.toHaveBeenCalled()
        expect(page.location.href).toBe("")
        expect([...session.map]).toEqual([])
    }

    it.each(PROVIDERS)("links %s through the verified flow only", (provider) => {
        openProfile("available", "available", "available")
        click(provider)
        expect(owner.startOwnerLink.mock.calls).toEqual([[provider]])
        expectNoOrdinaryLink()
    })

    it.each<LinkState>(["unknown", "current", "only", "locked", "linked"])("does nothing for a provider that is %s", (state) => {
        openProfile(state, state, state)
        for (const provider of PROVIDERS) {
            click(provider)
            expect(buttons.get(provider)).toMatchObject({ disabled: true, isLinked: state !== "unknown" })
        }
        expect(owner.startOwnerLink).not.toHaveBeenCalled()
        expectNoOrdinaryLink()
    })

    it("does nothing while a request runs", () => {
        owner.busy = true
        openProfile("available", "available", "available")
        for (const provider of PROVIDERS) click(provider)
        expect(owner.startOwnerLink).not.toHaveBeenCalled()
        expectNoOrdinaryLink()
    })

    it("does not fall back to anything in a left-over demo mode", () => {
        local.setItem("fitcore_demo_mode", "true")
        const html = openProfile("unknown", "unknown", "unknown")
        click("google")
        expect(html).not.toContain("테스트 모드")
        expect(toast.error).not.toHaveBeenCalled()
        expectNoOrdinaryLink()
    })

    it("tells the current, the linked and the free provider apart", () => {
        const html = openProfile("current", "linked", "available")
        for (const line of ["지금 로그인한 방법이에요", "이 방법으로도 지금 프로필에 로그인할 수 있어요", "직접 로그인해 본인 계정인지 확인해요"]) {
            expect(html).toContain(line)
        }
        const unlink = [...html.matchAll(/<button([^>]*)>([^<]*연결 해제)<\/button>/g)].map(([, attributes, label]) => [label, attributes.includes('disabled=""')])
        expect(unlink).toEqual([
            ["카카오 연결 해제", true],
            ["네이버 연결 해제", false],
        ])
    })
})
