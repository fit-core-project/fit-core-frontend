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
    default: { getAccess: env.request },
}))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (state: typeof env.auth) => unknown) => select(env.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/lib/axios/authRedirect", () => ({ buildLoginUrl: (path: string) => `/login?next=${encodeURIComponent(path)}` }))
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/accounts" }))
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement("a", props) }))

import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import { AccountActions } from "@/app/admin/accounts/_components/AccountDetail"
import { DecisionSheet, type Decision } from "@/app/admin/accounts/_components/DecisionSheet"
import type { AccountSummary } from "@/app/admin/accounts/_lib/trainerAdminApi"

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
        expect(render()).toContain("/login?next=%2Fadmin%2Faccounts")
        expect(render()).not.toContain("관리자 전용 내용")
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
        const html = render({ kind: "suspend", currentRole: "MEMBER", targetLabel: "운동하는곰 (be***)" })
        expect(html).toContain("운동하는곰 (be***)")
        expect(html).toMatch(/<option value="" selected="">사유를 선택하세요/)
        expect(html).toContain("대상 계정과 끝나는 연결을 확인했어요")
        expect(html).not.toContain('checked=""')
    })

    it.each([
        [3, "지금 연결된 3건이 바로 끝나요."],
        [0, "지금 연결된 상대가 없어요."],
        [null, "지금 연결된 수를 확인하지 못했어요."],
    ])("says how many connections end: %j", (endingLinks, text) => {
        for (const kind of ["suspend", "demote"] as const) {
            expect(render({ kind, currentRole: "TRAINER", targetLabel: "곰", endingLinks })).toContain(text)
        }
    })

    it("does not restore the trainer status unless asked", () => {
        const html = render({ kind: "restore", currentRole: "MEMBER", targetLabel: "곰", trainerRestore: "choice" })
        expect(html).toContain("트레이너 자격도 함께 복구")
        expect(html).not.toContain('checked=""')
    })

    it.each([
        ["grant", "MEMBER", "회원 → 트레이너"],
        ["grantAdmin", "MEMBER", "회원 → 관리자"],
        ["grantAdmin", "TRAINER", "트레이너 → 관리자"],
        ["demote", "TRAINER", "트레이너 → 회원"],
        ["demote", "ADMIN", "관리자 → 회원"],
        ["grant", "ADMIN", "관리자 → 트레이너"],
    ] as const)("%s from %s names the target and the change, and starts unconfirmed", (kind, currentRole, change) => {
        const html = render({ kind, currentRole, targetLabel: "운동하는곰 (be***)" })
        expect(html).toContain("대상: 운동하는곰 (be***)")
        expect(html).toContain(change)
        expect(html).toContain('type="checkbox"')
        expect(html).not.toContain('checked=""')
        expect(html.includes("믿을 수 있는 운영자에게만 주세요")).toBe(kind === "grantAdmin")
    })
})

describe("decision buttons", () => {
    const account: AccountSummary = {
        accountId: "account-1",
        nickname: "곰",
        maskedEmail: "be***@example.invalid",
        status: "ACTIVE",
        role: "MEMBER",
        trainerStatus: null,
        owner: false,
        activeLinkCount: 0,
        createdAt: null,
    }
    const render = (owner: boolean, patch: Partial<AccountSummary> = {}) =>
        renderToStaticMarkup(
            createElement(AccountActions, { actor: { accountId: "actor-1", owner }, account: { ...account, ...patch }, onDecide: noop }),
        )

    it("offers both roles to the owner", () => {
        const html = render(true)
        for (const label of ["트레이너로 변경", "관리자로 변경", "계정 정지"]) expect(html).toContain(label)
        expect(render(true, { role: "ADMIN" })).toContain("일반 회원으로 변경")
    })

    it("offers another admin the suspension only, and says who changes roles", () => {
        for (const role of ["MEMBER", "TRAINER"] as const) {
            expect(render(false, { role }).match(/<button/g)).toHaveLength(1)
            expect(render(false, { role })).toContain("계정 정지")
            expect(render(false, { role })).toContain("역할은 소유자만 바꿀 수 있어요.")
        }
        expect(render(false, { role: "ADMIN" })).not.toContain("<button")
    })

    it("offers nothing for the owner's account or an unconfirmed one", () => {
        for (const isOwner of [true, false]) {
            for (const owner of [true, null]) expect(render(isOwner, { role: "ADMIN", owner })).not.toContain("<button")
        }
    })
})
