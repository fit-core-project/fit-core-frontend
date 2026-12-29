/** The links in the profile: the screens this login was invited to, and the member's own analysis consent. On the real React DOM. */
import { StrictMode, type ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { OWNER, all, installDom, mount, names, screen, signIn, unmount } from "./sandbox-pt-dom"
import { answer, completeDom, makeHttp, refusal, rest, sent } from "./staff-dom"

const state = vi.hoisted(() => ({ http: null as unknown, persona: false, demo: false, auth: { token: null as string | null, isLoading: false, loginId: 1 } }))

vi.mock("@/lib/axios/AxiosController", () => ({
    default: Object.fromEntries((["get", "post", "put", "delete"] as const).map((method) => [method, (...args: unknown[]) => (state.http as Record<string, (...a: unknown[]) => unknown>)[method](...args)])),
}))
// The page of a test role is signed in as that role, so only the check for the role itself can keep the links away.
vi.mock("@/lib/persona/page", async (original) => ({
    ...(await original<object>()),
    isPersonaPage: () => state.persona,
    activePersona: () => (state.persona ? { token: state.auth.token } : null),
}))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (auth: typeof state.auth) => unknown) => select(state.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => state.demo }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast: {} }))
vi.mock("@/app/components/RoleMenu", () => ({ default: () => <p>역할 메뉴</p> }))
vi.mock("@/app/my/profile/ownerLink/OwnerLinkBoundary", () => ({ default: () => null }))

const { storage } = installDom()
completeDom()

const http = makeHttp()
const MODE = "GET /api/v1/auth/mode"
/** Nothing is verified and nothing is open: what the server says about a grant whose second factor has run out. */
const mode = (grants: string[], extra: object = {}) => ({
    mode: "MEMBER", availableModes: ["MEMBER"], accountRole: "MEMBER", owner: false, grants,
    mfa: { required: grants.length > 0, verified: false, verifiedUntil: null },
    access: { trainer: false, admin: false, operator: false, research: false },
    ...extra,
})
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: object) => `${encode({ alg: "none" })}.${encode(claims)}.sig`
const OTHER = token({ sub: "other@example.invalid" })
const DEMO = token({ sub: OWNER.accountId, demo: true })

let StaffLinks: () => ReactNode
let AnalysisConsentLink: () => ReactNode
let Profile: typeof import("@/app/my/profile/Profile").default

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    StaffLinks = (await import("@/app/my/profile/StaffLinks")).default
    AnalysisConsentLink = (await import("@/app/my/profile/AnalysisConsentLink")).default
    Profile = (await import("@/app/my/profile/Profile")).default
})
beforeEach(() => {
    state.http = http
    state.persona = false
    state.demo = false
    // A new login each time, so nothing remembered by the test before counts.
    Object.assign(state.auth, { token: OWNER.token, isLoading: false, loginId: state.auth.loginId + 1 })
    signIn()
})
afterEach(() => vi.restoreAllMocks())

const links = () => all("A").map((el) => el.getAttribute("href")).filter((href) => href !== "/invite")
const open = async (element = <StaffLinks />) => {
    await mount(element)
    await rest()
}

describe("which screens are offered", () => {
    it.each([
        [["RESEARCHER"], ["/research"]],
        [["OPERATOR"], ["/operations"]],
        [["OPERATOR", "RESEARCHER"], ["/research", "/operations"]],
        [["SOMETHING_NEW"], []],
        [[], []],
    ])("for the grants %j: %j, also with an expired second factor", async (grants, expected) => {
        answer(http, { [MODE]: mode(grants) })
        await open()
        expect(links()).toEqual(expected)
        expect(sent(http)).toEqual([MODE])
    })

    it("offers the owner and an older admin nothing without a grant of their own", async () => {
        answer(http, { [MODE]: mode([], { owner: true, accountRole: "ADMIN", access: { trainer: false, admin: true, operator: true, research: true } }) })
        await open()
        expect(screen()).toBe("")
    })

    it.each([
        ["the server has no delegation yet", refusal(404)],
        ["it is refused", refusal(403)],
        ["it fails", refusal(500)],
        ["the answer is something else", "<html>"],
    ])("shows nothing at all when %s", async (_name, result) => {
        answer(http, { [MODE]: result })
        await open()
        expect(sent(http)).toEqual([MODE])
        expect(screen()).toBe("")
    })
})

describe("how often it asks", () => {
    it("asks once for all visits, and shows the links at once when coming back", async () => {
        answer(http, { [MODE]: mode(["RESEARCHER"]) })
        await open()
        await mount(<StaffLinks />)
        expect(links()).toEqual(["/research"])
        await open(<StrictMode><StaffLinks /></StrictMode>)
        expect(sent(http)).toEqual([MODE])
    })

    it("still uses the answer when the screen was left before it came", async () => {
        let finish: (value: unknown) => void = () => {}
        answer(http, { [MODE]: () => new Promise((resolve) => (finish = resolve)) })
        await open(<StrictMode><StaffLinks /></StrictMode>)
        await unmount()
        await open()
        expect(links()).toEqual([])
        finish(mode(["OPERATOR"]))
        await rest()
        expect(links()).toEqual(["/operations"])
        expect(sent(http)).toEqual([MODE])
    })

    it("asks again after five minutes, keeps the links until then and drops what was taken away", async () => {
        answer(http, { [MODE]: mode(["RESEARCHER"]) })
        await open()
        const now = Date.now()
        const clock = vi.spyOn(Date, "now").mockReturnValue(now + 4 * 60_000)
        await open()
        expect(sent(http)).toHaveLength(1)

        let finish: (value: unknown) => void = () => {}
        answer(http, { [MODE]: () => new Promise((resolve) => (finish = resolve)) })
        clock.mockReturnValue(now + 6 * 60_000)
        await open()
        expect([sent(http), links()]).toEqual([[MODE], ["/research"]])
        finish(mode([]))
        await rest()
        expect(links()).toEqual([])
    })

    it("does not repeat a failure by itself, but asks again on the next visit", async () => {
        answer(http, { [MODE]: refusal(502) })
        await open()
        expect(sent(http)).toEqual([MODE])
        answer(http, { [MODE]: mode(["RESEARCHER"]) })
        await open()
        expect(links()).toEqual(["/research"])
    })
})

describe("whose grants they are", () => {
    it("never shows the links of the account before", async () => {
        answer(http, { [MODE]: mode(["RESEARCHER", "OPERATOR"]) })
        await open()
        expect(links()).toHaveLength(2)

        state.auth.token = OTHER
        signIn(OTHER)
        let finish: (value: unknown) => void = () => {}
        answer(http, { [MODE]: () => new Promise((resolve) => (finish = resolve)) })
        await open()
        expect(links()).toEqual([])
        finish(mode([]))
        await rest()
        expect([sent(http), links()]).toEqual([[MODE], []])
    })

    it("does not keep an answer that came while another tab signed in with another account", async () => {
        answer(http, {
            [MODE]: () => {
                signIn(OTHER)
                return mode(["OPERATOR"])
            },
        })
        await open()
        expect(links()).toEqual([])
        signIn()
        answer(http, { [MODE]: mode([]) })
        await open()
        expect([sent(http), links()]).toEqual([[MODE], []])
    })
})

const NOBODY: [string, () => void][] = [
    ["while the login is still being read", () => void (state.auth.isLoading = true)],
    ["when signed out", () => void (state.auth.token = null)],
    ["when another tab signed out", () => void storage.delete("auth-storage")],
    ["when another tab signed in with another account", () => signIn(OTHER)],
    ["on the page of a test role", () => void (state.persona = true)],
    ["in the demo", () => void (state.demo = true)],
    [
        "with a token of the demo",
        () => {
            state.auth.token = DEMO
            signIn(DEMO)
        },
    ],
]

describe("in the profile", () => {
    const person = { name: "이름", nickname: "별명", email: OWNER.accountId, profileImageUrl: null, linkedProviders: [] }
    const profile = () => <Profile profile={person as never} logout={() => {}} onEdit={() => {}} />

    it("stand right below the role menu, next to the member's own consent", async () => {
        answer(http, { [MODE]: mode(["RESEARCHER", "OPERATOR"]) })
        await open(profile())
        expect(links()).toEqual(["/research", "/operations", "/my/analysis-consent"])
        expect(screen()).toMatch(/역할 메뉴 맡은 업무 연구 환경 .* 운영 화면 .* 내 기록 활용 분석 동의 .* 소셜 계정 연동/)
    })

    it("leave an ordinary member only the consent", async () => {
        answer(http, { [MODE]: mode([]) })
        await open(profile())
        expect(links()).toEqual(["/my/analysis-consent"])
        expect(screen()).not.toContain("맡은 업무")
    })

    it.each(NOBODY)("are gone and nothing is sent %s", async (_name, arrange) => {
        answer(http, { [MODE]: mode(["RESEARCHER", "OPERATOR"]) })
        arrange()
        await open(profile())
        // The profile itself is there, so this is not an empty page.
        expect(names()).toContain("로그아웃")
        expect([links(), sent(http)]).toEqual([[], []])
    })

    it("the consent link asks the server nothing", async () => {
        await open(<AnalysisConsentLink />)
        expect([links(), sent(http)]).toEqual([["/my/analysis-consent"], []])
    })
})
