import type { ReactElement, ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import RoleMenu, { AccountRoleMenu } from "@/app/components/RoleMenu"
import Settings from "@/app/my/settings/Settings"
import Profile from "@/app/my/profile/Profile"
import trainerApi from "@/app/trainer/api"
import type { TrainerMe } from "@/app/trainer/contract"
import { screenName } from "@/app/trainer/help/helpRoutes"
import { buildDemoProfile } from "./fixtures/demoProfile"

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null as { role: string } | null }))
const resource = vi.hoisted(() => ({ use: vi.fn() }))
const snapshot = vi.hoisted(() => ({ account: null as string | null, demo: false }))

vi.mock("react", async (original) => ({
    ...(await original<typeof import("react")>()),
    // A static render would use the server snapshots, which never have a stored login.
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}))
vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/app/trainer/useAccountResource", () => ({ useAccountResource: resource.use }))
vi.mock("@/app/trainer/session", async (original) => ({
    ...(await original<typeof import("@/app/trainer/session")>()),
    readRequestAccountId: () => snapshot.account,
}))
vi.mock("@/utils/demoMode", async (original) => ({
    ...(await original<typeof import("@/utils/demoMode")>()),
    isDemoMode: () => snapshot.demo,
}))
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
// view-mode.test.tsx is about what it shows.
vi.mock("@/app/components/ModeSwitch", () => ({ default: () => "[모드 전환]" }))
vi.mock("@/components/AppInstall",() => ({ AppInstallRow: () => null }))
vi.mock("next/link", () => ({
    default: function MockLink({ href, children }: { href: string; children: ReactNode }) {
        return <a href={href}>{children}</a>
    },
}))

const ME = "me@example.invalid"
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: object) => `${encode({ alg: "none" })}.${encode(claims)}.sig`
const html = (element: ReactElement) => renderToStaticMarkup(element)
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1])
const answer = (data: TrainerMe | null, error: string | null = null) =>
    resource.use.mockReturnValue({ data, error, loading: !data && !error, reload: vi.fn(), mutate: vi.fn() })

const MEMBER = ["/trainer", "/trainer/members", "/trainer/shares", "/coaching", "/pt-calendar", "/challenge", "/privacy/trainer", "/ai-budget"]
const TRAINER = ["/trainer", "/trainer/members", "/trainer/shares", "/coaching", "/pt-calendar", "/trainer/help", "/privacy/trainer", "/ai-budget"]
const ADMIN = ["/admin/accounts", "/privacy/trainer/reports", "/ai-budget"]
const APPLICATION_STATES = ["NONE", "PENDING", "APPROVED", "REJECTED", "REVOKED"] as const

beforeEach(() => {
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    auth.token = token({ sub: ME, auth: "ROLE_USER" })
    auth.user = { role: "ROLE_USER" }
    auth.isLoading = false
    snapshot.account = ME
    snapshot.demo = false
    resource.use.mockReset()
    answer({ role: "MEMBER", applicationStatus: "NONE" })
})
afterEach(() => vi.unstubAllEnvs())

describe("role menu", () => {
    it.each<[TrainerMe["role"], string[]]>([
        ["MEMBER", MEMBER],
        ["TRAINER", TRAINER],
        ["ADMIN", ADMIN],
    ])("shows exactly the screens of %s, whatever an old application says", (role, expected) => {
        for (const applicationStatus of APPLICATION_STATES) {
            answer({ role, applicationStatus })
            const markup = html(<RoleMenu />)
            expect(hrefs(markup)).toEqual(expected)
            expect(markup).toContain("AI 이용 상태")
            expect(markup).not.toContain("트레이너 신청")
        }
        expect(resource.use).toHaveBeenCalledWith(ME, trainerApi.getMe)
    })

    it("names the entries in Korean", () => {
        const markup = html(<RoleMenu />)
        for (const label of ["내 메뉴", "회원 신청", "PT 캘린더"]) expect(markup).toContain(label)
        expect(markup).not.toContain("코치 AI 비서")
    })

    it("offers a trainer the assistant by the name its own screen has", () => {
        answer({ role: "TRAINER", applicationStatus: "APPROVED" })
        expect(html(<RoleMenu />)).toMatch(/<a href="\/trainer\/help">코치 AI 비서/)
        expect(screenName("/trainer/help")).toBe("코치 AI 비서")
    })

    it("shows the financial page only for an owner", () => {
        answer({ role: "ADMIN", applicationStatus: "NONE", owner: false })
        expect(hrefs(html(<RoleMenu />))).not.toContain("/admin/ai-budget")
        answer({ role: "ADMIN", applicationStatus: "NONE", owner: true })
        expect(hrefs(html(<RoleMenu />))).toContain("/admin/ai-budget")
    })

    it("follows each feature flag", () => {
        answer({ role: "TRAINER", applicationStatus: "APPROVED" })
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "")
        expect(html(<RoleMenu />)).not.toMatch(/pt-calendar|trainer\/help/)
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        resource.use.mockClear()
        expect(html(<RoleMenu />)).toBe("")
        expect(resource.use).not.toHaveBeenCalled()
    })

    it.each([[null], ["forbidden"], ["unavailable"]])("offers only the common entry while the role is unknown (%s)", (error) => {
        answer(null, error)
        const markup = html(<AccountRoleMenu accountId={ME} />)
        expect(hrefs(markup)).toEqual(["/trainer"])
        expect(markup.includes("다시 확인")).toBe(error !== null)
    })

    it.each<[string, () => void]>([
        ["loading", () => void (auth.isLoading = true)],
        ["signed out", () => void (auth.token = null)],
        ["signed out in another tab", () => void (snapshot.account = null)],
        ["switched in another tab", () => void (snapshot.account = "other@example.invalid")],
        ["demo mode", () => void (snapshot.demo = true)],
        ["a demo token", () => void (auth.token = token({ sub: ME, demo: true }))],
    ])("shows and asks nothing when %s", (_name, arrange) => {
        arrange()
        expect(html(<RoleMenu />)).toBe("")
        expect(resource.use).not.toHaveBeenCalled()
    })
})

describe("old ROLE_ADMIN and the account role", () => {
    it("opens only /admin for the token role, also while the trainer flag is off", () => {
        auth.user = { role: "ROLE_USER,ROLE_ADMIN" }
        expect(hrefs(html(<RoleMenu />))).toEqual([...MEMBER, "/admin"])
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(hrefs(html(<RoleMenu />))).toEqual(["/admin"])
    })

    it("does not send an account ADMIN without the token role to /admin, which would bounce", () => {
        answer({ role: "ADMIN", applicationStatus: "NONE" })
        expect(hrefs(html(<RoleMenu />))).not.toContain("/admin")
    })
})

it("is on the profile only, and the settings lead there without repeating it", () => {
    const profile = html(<Profile profile={buildDemoProfile("2026-12-29")} logout={() => {}} onEdit={() => {}} />)
    expect(hrefs(profile)).toEqual(expect.arrayContaining(MEMBER))

    const settings = html(<Settings />)
    expect(hrefs(settings).filter((href) => MEMBER.includes(href))).toEqual([])
    expect(hrefs(settings).slice(0, 3)).toEqual(["/my", "/my?tab=workout", "/my?tab=nutrition"])
    expect(settings).not.toContain("내 메뉴")
    // The modes come before everything else, and the header no longer says that this is a beta.
    expect(settings.indexOf("[모드 전환]")).toBeGreaterThan(-1)
    expect(settings.indexOf("[모드 전환]")).toBeLessThan(settings.indexOf("내 프로필과 메뉴"))
    expect(settings).toContain("베타")
})
