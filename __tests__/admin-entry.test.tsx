import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AdminBackLink from "@/app/admin/accounts/_components/AdminBackLink"
import AdminPage from "@/app/admin/page"

/* How an admin gets to the account management and back. Synthetic data. */
const auth = vi.hoisted(() => ({ user: null as { email: string; role: string } | null }))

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
        expect(hrefs(markup)).toEqual(["/admin/accounts", "/admin/ai-budget", "/admin/exercises"])
        for (const words of ["회원·계정 관리", "역할 변경", "이용 정지·복구"]) expect(markup).toContain(words)
    })

    it("does not link to it while the feature is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(hrefs(renderToStaticMarkup(<AdminPage />))).toEqual(["/admin/exercises"])
    })
})

describe("the way back", () => {
    it.each([
        ["ROLE_USER,ROLE_ADMIN", "/admin", "관리자 대시보드"],
        // /admin would send this admin away: its role is only on the server, not in the login token.
        ["ROLE_USER", "/my", "마이페이지"],
    ])("goes from %s to %s", (role, href, label) => {
        auth.user = { email: "admin@example.invalid", role }
        const markup = renderToStaticMarkup(<AdminBackLink />)
        expect(hrefs(markup)).toEqual([href])
        expect(markup).toContain(label)
    })

    it("does not need a loaded login", () => {
        auth.user = null
        expect(hrefs(renderToStaticMarkup(<AdminBackLink />))).toEqual(["/my"])
    })
})
