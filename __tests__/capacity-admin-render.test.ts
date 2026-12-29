import { createElement, type AnchorHTMLAttributes, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/admin/accounts/_lib/trainerAdminClient", () => ({
    TRAINER_ENABLED: true,
    capacityAdminApi: { getCapacity: vi.fn(), setCapacity: vi.fn() },
    default: {},
}))
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement("a", props) }))

import { AccountFacts } from "@/app/admin/accounts/_components/AccountDetail"
import { AccountRow } from "@/app/admin/accounts/_components/AccountsPanel"
import { CapacityFacts, CapacityForm, CapacityTagView } from "@/app/admin/accounts/_components/CapacitySection"
import { TrainerAdminError, type AccountSummary } from "@/app/admin/accounts/_lib/trainerAdminApi"

const noop = () => {}

const member: AccountSummary = {
    accountId: "account-1",
    nickname: "곰",
    maskedEmail: "be***@example.invalid",
    status: "ACTIVE",
    role: "MEMBER",
    trainerStatus: null,
    owner: false,
    activeLinkCount: null,
    createdAt: null,
}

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

    it("marks the owner, and only when the server said so", () => {
        const facts = (account: AccountSummary) => renderToStaticMarkup(createElement(AccountFacts, { account }))
        for (const show of [row, facts]) {
            expect(show({ ...member, role: "ADMIN", owner: true })).toContain("소유자")
            expect(show({ ...member, role: "ADMIN", owner: false })).not.toContain("소유자")
            expect(show({ ...member, role: "ADMIN", owner: null })).not.toContain("소유자")
        }
    })

    it("leaves out the link count that V14 does not send", () => {
        expect(row(member)).not.toContain("활성 연결")
        expect(renderToStaticMarkup(createElement(AccountFacts, { account: member }))).not.toContain("활성 연결")
        expect(renderToStaticMarkup(createElement(AccountFacts, { account: { ...member, activeLinkCount: 2 } }))).toContain("활성 연결")
    })
})
