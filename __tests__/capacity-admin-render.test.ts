import { createElement, type AnchorHTMLAttributes, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
    approveTrainer: vi.fn(() => Promise.resolve({ changed: true })),
    getCapacity: vi.fn(),
    setCapacity: vi.fn(),
    rejectApplication: vi.fn(() => Promise.resolve({ changed: true })),
}))

vi.mock("@/app/admin/accounts/_lib/trainerAdminClient", () => ({
    TRAINER_ENABLED: true,
    capacityAdminApi: { approveTrainer: api.approveTrainer, getCapacity: api.getCapacity, setCapacity: api.setCapacity },
    default: { rejectApplication: api.rejectApplication },
}))
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement("a", props) }))

import { AccountFacts } from "@/app/admin/accounts/_components/AccountDetail"
import { AccountRow } from "@/app/admin/accounts/_components/AccountsPanel"
import { ApplicationCard, sendApplicationDecision } from "@/app/admin/accounts/_components/ApplicationsPanel"
import { CapacityFacts, CapacityForm, CapacityTagView } from "@/app/admin/accounts/_components/CapacitySection"
import { DecisionSheet, type Decision } from "@/app/admin/accounts/_components/DecisionSheet"
import { TrainerAdminError, type AccountSummary, type AdminApplication } from "@/app/admin/accounts/_lib/trainerAdminApi"

const noop = () => {}

const member: AccountSummary = {
    accountId: "account-1",
    nickname: "곰",
    maskedEmail: "be***@example.invalid",
    status: "ACTIVE",
    role: "MEMBER",
    trainerStatus: null,
    activeLinkCount: null,
    createdAt: null,
}
const application: AdminApplication = {
    applicationId: "12",
    displayName: "곰트레이너",
    introduction: null,
    status: "PENDING",
    reasonCode: null,
    submittedAt: null,
    decidedAt: null,
    accountId: member.accountId,
    nickname: member.nickname,
    maskedEmail: member.maskedEmail,
    applicant: member,
    linkedProviders: ["google"],
}

beforeEach(() => {
    vi.clearAllMocks()
})

describe("approval sheet", () => {
    const render = (decision: Omit<Decision, "submit">) =>
        renderToStaticMarkup(
            createElement(DecisionSheet, {
                decision: { ...decision, submit: () => Promise.resolve({ changed: true }) },
                open: true,
                onClose: noop,
                onSettled: noop,
            }),
        )

    it("starts from 10 members and shows the number that will be saved", () => {
        const html = render({ kind: "approve", targetLabel: "곰트레이너" })
        expect(html).toContain("최대 회원 수")
        expect(html).toMatch(/<input[^>]*value="10"/)
        expect(html).toContain("승인하면 지금 보이는 값이 저장되고")
    })

    it.each(["reject", "suspend", "restore", "revoke"] as const)("asks for no capacity on %s", (kind) => {
        expect(render({ kind, targetLabel: "곰트레이너" })).not.toContain("최대 회원 수")
    })

    it("shows the identity check", () => {
        const html = render({ kind: "approve", targetLabel: "곰트레이너", caution: "로그인 계정이 2개 연결돼 있어요" })
        expect(html).toContain("본인 확인이 필요해요")
        expect(html).toContain("로그인 계정이 2개 연결돼 있어요")
    })
})

describe("sendApplicationDecision", () => {
    it("approves with the capacity from the sheet", async () => {
        await sendApplicationDecision(application, "approve", { reasonCode: "OWNER_REQUEST", maxMembers: 25 })
        expect(api.approveTrainer.mock.calls).toStrictEqual([
            [{ applicationId: "12", accountId: "account-1", reasonCode: "OWNER_REQUEST", maxMembers: 25 }],
        ])
        expect(api.setCapacity).not.toHaveBeenCalled()
    })

    it("rejects without a capacity", async () => {
        await sendApplicationDecision(application, "reject", { reasonCode: "OTHER", maxMembers: null })
        expect(api.rejectApplication.mock.calls).toStrictEqual([["12", "OTHER"]])
        expect(api.approveTrainer).not.toHaveBeenCalled()
    })
})

describe("application card", () => {
    const render = (patch: Partial<AdminApplication>) =>
        renderToStaticMarkup(createElement(ApplicationCard, { application: { ...application, ...patch }, onDecide: noop }))

    it("offers both decisions for an active member and names the linked logins", () => {
        const html = render({ linkedProviders: ["google", "naver"] })
        expect(html).toContain("곰트레이너 신청 승인")
        expect(html).toContain("곰트레이너 신청 거절")
        expect(html).toContain("Google, 네이버")
    })

    it.each<[string, AdminApplication["applicant"]]>([
        ["an applicant who left", null],
        ["the owner's own account", { ...member, role: "ADMIN" }],
        ["a suspended account", { ...member, status: "BANNED" }],
    ])("offers only a rejection for %s", (_name, applicant) => {
        const html = render({ applicant })
        expect(html).not.toContain("신청 승인")
        expect(html).toContain("신청 거절")
    })
})

describe("capacity form", () => {
    const unset = { maxMembers: null, activeCount: 0, remaining: 0 }
    const saved = { maxMembers: 10, activeCount: 7, remaining: 3 }
    const render = (props: Pick<ComponentProps<typeof CapacityForm>, "capacity" | "value"> & { pending?: boolean }) =>
        renderToStaticMarkup(createElement(CapacityForm, { pending: false, onChange: noop, onSave: noop, ...props }))
    const DISABLED_BUTTON = /<button[^>]* disabled=""/

    it("marks the default as unsaved and lets the admin save it", () => {
        const html = render({ capacity: unset, value: "10" })
        expect(html).toContain("아직 저장되지 않은 기본값")
        expect(html).not.toMatch(DISABLED_BUTTON)
    })

    it.each([
        ["nothing has changed", "10"],
        ["the field is empty", ""],
        ["the number is below the current members", "6"],
        ["the value is not a whole number", "10.5"],
    ])("cannot be saved while %s", (_name, value) => {
        expect(render({ capacity: saved, value })).toMatch(DISABLED_BUTTON)
    })

    it("can be reduced to exactly the current members", () => {
        expect(render({ capacity: saved, value: "7" })).not.toMatch(DISABLED_BUTTON)
    })

    it("says why a reduction is refused", () => {
        expect(render({ capacity: saved, value: "6" })).toContain("현재 회원이 7명이라")
    })

    it("cannot be sent twice", () => {
        const html = render({ capacity: saved, value: "20", pending: true })
        expect(html).toMatch(DISABLED_BUTTON)
        expect(html).toContain("저장 중")
    })
})

describe("capacity numbers", () => {
    it("shows the maximum, the current members and the seats left", () => {
        const html = renderToStaticMarkup(createElement(CapacityFacts, { capacity: { maxMembers: 10, activeCount: 7, remaining: 3 } }))
        expect(html).toContain("10명")
        expect(html).toContain("7명")
        expect(html).toContain("3자리")
    })

    it("does not present the default as a saved capacity", () => {
        const html = renderToStaticMarkup(createElement(CapacityFacts, { capacity: { maxMembers: null, activeCount: 0, remaining: 0 } }))
        expect(html).toContain("설정 안 됨")
        expect(html).not.toContain("10명")
    })

    it("never shows a number it could not confirm in the list", () => {
        const tag = (remote: ComponentProps<typeof CapacityTagView>["remote"]) => renderToStaticMarkup(createElement(CapacityTagView, { remote }))
        expect(tag({ phase: "loading" })).toContain("정원 확인 중")
        expect(tag({ phase: "failed", error: new TrainerAdminError("server") })).toContain("정원 확인 안 됨")
        expect(tag({ phase: "ready", data: null })).toContain("정원 확인 안 됨")
        expect(tag({ phase: "ready", data: { maxMembers: 10, activeCount: 7, remaining: 3 } })).toContain("정원 7/10명, 3자리 남음")
    })
})

describe("account list and detail", () => {
    const row = (account: AccountSummary) => renderToStaticMarkup(createElement(AccountRow, { account, onOpen: noop }))

    it("asks for a capacity only on trainer rows", () => {
        expect(row({ ...member, role: "TRAINER", trainerStatus: "APPROVED" })).toContain("정원 확인 중")
        expect(row(member)).not.toContain("정원")
    })

    it("leaves out the link count that V14 does not send", () => {
        expect(row(member)).not.toContain("활성 연결")
        expect(renderToStaticMarkup(createElement(AccountFacts, { account: member }))).not.toContain("활성 연결")
        expect(renderToStaticMarkup(createElement(AccountFacts, { account: { ...member, activeLinkCount: 2 } }))).toContain("활성 연결")
    })
})
