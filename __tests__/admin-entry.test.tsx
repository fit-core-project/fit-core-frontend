import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AdminHeader from "@/app/admin/_components/AdminHeader"
import AdminPage from "@/app/admin/page"

/* How an admin gets to the account management and back. Synthetic data. */
const auth = vi.hoisted(() => ({ user: null as { email: string; role: string } | null }))
const at = vi.hoisted(() => ({ path: "/admin/accounts" }))

vi.mock("next/navigation", () => ({ usePathname: () => at.path }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (state: typeof auth) => unknown) => select(auth) }))
vi.mock("@/app/admin/ai-budget/AiBudgetAdminEntry", () => ({ AiBudgetAdminEntry: () => <a href="/admin/ai-budget">AI 예산</a> }))
vi.mock("next/link", () => ({
    default: function MockLink({ href, children }: { href: string; children: ReactNode }) {
        return <a href={href}>{children}</a>
    },
}))

const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1])

beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    auth.user = { email: "owner@example.invalid", role: "ROLE_USER,ROLE_ADMIN" }
})
afterEach(() => vi.unstubAllEnvs())

describe("the admin dashboard", () => {
    it("starts with the account management and says what it is for", () => {
        const markup = renderToStaticMarkup(<AdminPage />)
        expect(hrefs(markup)).toEqual([
            "/admin/accounts",
            "/admin/accounts/trainers",
            "/admin/accounts/operations",
            "/admin/accounts/audit",
            // The delegation screens belong to another part of the app. This page only leads there.
            "/admin/delegation",
            "/admin/ai-budget",
            "/admin/exercises",
        ])
        for (const words of ["회원·계정 관리", "역할 변경", "이용 정지·복구", "지금 확인할 일"]) expect(markup).toContain(words)
    })

    it("shows no personal data and no database names", () => {
        const markup = renderToStaticMarkup(<AdminPage />)
        expect(markup).not.toContain("example.invalid")
        expect(markup).not.toContain("exercise_tier")
    })

    it("does not link to it while the feature is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        const markup = renderToStaticMarkup(<AdminPage />)
        expect(hrefs(markup)).toEqual(["/admin/exercises"])
        expect(markup).not.toContain("지금 확인할 일")
    })
})

describe("the way back", () => {
    it.each([
        ["ROLE_USER,ROLE_ADMIN", "/admin/accounts", "/admin", "관리자 대시보드"],
        ["ROLE_USER,ROLE_ADMIN", "/admin/ai-budget", "/admin", "관리자 대시보드"],
        // /admin would send this admin away: its role is only on the server, not in the login token.
        ["ROLE_USER", "/admin/accounts", "/my?tab=settings", "설정"],
        ["ROLE_USER", "/admin/delegation", "/admin/accounts", "계정 목록"],
        ["ROLE_USER", "/admin/ai-budget", "/admin/accounts", "계정 목록"],
    ])("goes for %s from %s to %s", (role, path, href, label) => {
        auth.user = { email: "admin@example.invalid", role }
        at.path = path
        const markup = renderToStaticMarkup(<AdminHeader title="제목" />)
        expect(hrefs(markup)).toEqual([href])
        expect(markup).toContain(label)
        expect(markup.match(/<h1/g)).toHaveLength(1)
    })

    it("does not need a loaded login", () => {
        auth.user = null
        at.path = "/admin/accounts"
        expect(hrefs(renderToStaticMarkup(<AdminHeader title="제목" />))).toEqual(["/my?tab=settings"])
    })
})
