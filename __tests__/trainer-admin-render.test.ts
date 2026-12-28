import { createElement, type AnchorHTMLAttributes } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const env = vi.hoisted(() => ({
    enabled: true,
    auth: { token: "token" as string | null, isLoading: false },
    request: vi.fn(() => new Promise(() => {})),
}))

vi.mock("@/app/admin/accounts/_lib/trainerAdminClient", () => ({
    get TRAINER_ENABLED() {
        return env.enabled
    },
    default: { getAccess: env.request, getMyApplication: env.request },
}))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (state: typeof env.auth) => unknown) => select(env.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/lib/axios/authRedirect", () => ({ buildLoginUrl: (path: string) => `/login?next=${encodeURIComponent(path)}` }))
vi.mock("next/navigation", () => ({ usePathname: () => "/trainer/apply" }))
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement("a", props) }))

import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import { AccountActions } from "@/app/admin/accounts/_components/AccountDetail"
import { ApplicationCard } from "@/app/admin/accounts/_components/ApplicationsPanel"
import { DecisionSheet, type Decision } from "@/app/admin/accounts/_components/DecisionSheet"
import { AccessContext } from "@/app/admin/accounts/_lib/accessSession"
import type { AccountDetail, AdminApplication, TrainerAccess } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { ApplicationView } from "@/app/trainer/apply/_components/TrainerApply"

const noop = () => {}

/** Effects do not run in a server render, so these cover what is on screen before and without a verified role. */
describe("AccessGate", () => {
    const gate = { requireAdmin: true, children: "관리자 전용 내용" }
    const render = () => renderToStaticMarkup(createElement(AccessGate, gate))

    beforeEach(() => {
        env.enabled = true
        env.auth = { token: "token", isLoading: false }
    })

    it("shows nothing protected while the role is being checked", () => {
        expect(render()).toContain("권한을 확인하고 있어요")
        expect(render()).not.toContain("관리자 전용 내용")
    })

    it("shows nothing protected when the flag is off", () => {
        env.enabled = false
        expect(render()).toContain("지금은 사용할 수 없는 기능이에요")
        expect(render()).not.toContain("관리자 전용 내용")
    })

    it("offers a login that returns to the page when signed out", () => {
        env.auth = { token: null, isLoading: false }
        expect(render()).toContain("/login?next=%2Ftrainer%2Fapply")
        expect(render()).not.toContain("관리자 전용 내용")
    })
})

describe("trainer application page", () => {
    const render = (access: TrainerAccess) =>
        renderToStaticMarkup(
            createElement(
                AccessContext.Provider,
                { value: { access, lock: noop, recheck: noop } },
                createElement(ApplicationView, { onSettled: noop }),
            ),
        )

    it("shows an unconfirmed form to a member without an application", () => {
        const html = render({ role: "MEMBER", applicationStatus: "NONE" })
        expect(html).toContain("<form")
        expect(html).toContain('type="checkbox"')
        expect(html).not.toContain('checked=""')
    })

    it("lets a pending member withdraw before the details have loaded", () => {
        const html = render({ role: "MEMBER", applicationStatus: "PENDING" })
        expect(html).toContain("신청 취소")
        expect(html).not.toContain("<form")
    })

    it.each<TrainerAccess>([
        { role: "ADMIN", applicationStatus: "NONE" },
        { role: "TRAINER", applicationStatus: "APPROVED" },
        { role: "TRAINER", applicationStatus: "PENDING" },
        { role: "MEMBER", applicationStatus: "APPROVED" },
        { role: "MEMBER", applicationStatus: "REVOKED" },
    ])("offers neither a form nor a withdrawal to %j", (access) => {
        const html = render(access)
        expect(html).not.toContain("<form")
        expect(html).not.toContain("신청 취소")
    })
})

describe("DecisionSheet", () => {
    const render = (decision: Omit<Decision, "submit">) =>
        renderToStaticMarkup(
            createElement(DecisionSheet, {
                decision: { ...decision, submit: () => Promise.resolve({ changed: true }) },
                open: true,
                onClose: noop,
                onSettled: noop,
            }),
        )

    it("names the target and starts without a reason", () => {
        const html = render({ kind: "suspend", targetLabel: "운동하는곰 (be***)" })
        expect(html).toContain("운동하는곰 (be***)")
        expect(html).toMatch(/<option value="" selected="">사유를 선택하세요/)
        expect(html).not.toContain('type="checkbox"')
    })

    it("does not restore the trainer status unless asked", () => {
        const html = render({ kind: "restore", targetLabel: "곰", offerTrainerRestore: true })
        expect(html).toContain("트레이너 자격도 함께 복구")
        expect(html).not.toContain('checked=""')
    })
})

describe("decision buttons", () => {
    const account: AccountDetail = {
        accountId: "account-1",
        nickname: "곰",
        maskedEmail: "be***@example.invalid",
        status: "ACTIVE",
        role: "ADMIN",
        trainerStatus: null,
        activeLinkCount: 0,
        createdAt: null,
        links: [],
    }
    const application: AdminApplication = {
        applicationId: "app-1",
        displayName: "곰트레이너",
        introduction: "<img src=x onerror=alert(1)>",
        status: "PENDING",
        reasonCode: null,
        submittedAt: null,
        decidedAt: null,
        accountId: null,
        nickname: null,
        maskedEmail: null,
    }

    it("offers nothing for the owner's account", () => {
        expect(renderToStaticMarkup(createElement(AccountActions, { account, onDecide: noop }))).not.toContain("<button")
    })

    it("offers approval only while pending, and shows the introduction as text", () => {
        const card = (patch: Partial<AdminApplication>) =>
            renderToStaticMarkup(createElement(ApplicationCard, { application: { ...application, ...patch }, onDecide: noop }))
        expect(card({})).toContain("곰트레이너 신청 승인")
        expect(card({})).not.toContain("<img")
        expect(card({ status: "APPROVED" })).not.toContain("<button")
        expect(card({ status: "UNKNOWN" })).not.toContain("<button")
    })
})
