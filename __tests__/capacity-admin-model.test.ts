import { describe, expect, it } from "vitest"
import { shownAccount } from "@/app/admin/accounts/_lib/accessSession"
import { TrainerAdminError, type AccountDetail, type AccountSummary } from "@/app/admin/accounts/_lib/trainerAdminApi"
import {
    DEFAULT_MAX_MEMBERS,
    canEditCapacity,
    capacityFailureMessage,
    capacityLabel,
    capacityNotice,
    decisionOutcome,
    readMaxMembers,
    stateLabel,
} from "@/app/admin/accounts/_lib/trainerAdminModel"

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
const trainer: AccountSummary = { ...member, role: "TRAINER", trainerStatus: "APPROVED" }

describe("readMaxMembers", () => {
    it("starts from 10, which is a valid capacity", () => {
        expect(DEFAULT_MAX_MEMBERS).toBe(10)
        expect(readMaxMembers(String(DEFAULT_MAX_MEMBERS))).toEqual({ maxMembers: 10 })
    })

    it.each([
        ["1", 1],
        [" 25 ", 25],
        ["10000", 10_000],
    ])("reads %j", (text, maxMembers) => {
        expect(readMaxMembers(text)).toEqual({ maxMembers })
    })

    it.each(["", "   ", "0", "-1", "+5", "10.5", "1e3", "0x10", "10,000", "10명", "10001", "100000", "9".repeat(30)])("refuses %j", (text) => {
        expect(readMaxMembers(text)).toHaveProperty("error")
    })

    it("goes down to the current members and no further", () => {
        expect(readMaxMembers("7", 7)).toEqual({ maxMembers: 7 })
        expect(readMaxMembers("6", 7)).toEqual({ error: "현재 회원이 7명이라 그보다 적게 정할 수 없어요." })
    })
})

describe("capacity wording", () => {
    it("tells an unset capacity from a full one", () => {
        const unset = { maxMembers: null, activeCount: 0, remaining: 0 }
        const full = { maxMembers: 3, activeCount: 3, remaining: 0 }
        expect(capacityLabel(unset)).toBe("정원 미설정")
        expect(capacityLabel(full)).toBe("정원 3/3명, 0자리 남음")
        expect(capacityNotice(unset)).toContain("저장하기 전에는")
        expect(capacityNotice(full)).toContain("남은 자리가 없어")
        expect(capacityNotice({ maxMembers: 10, activeCount: 3, remaining: 7 })).toBeNull()
    })

    it("explains a refusal by what may have changed, and a lost reply as unknown", () => {
        expect(capacityFailureMessage(new TrainerAdminError("invalid")).body).toContain("현재 회원 수")
        expect(capacityFailureMessage(new TrainerAdminError("conflict")).body).toContain("현재 회원 수")
        expect(capacityFailureMessage(new TrainerAdminError("unreachable")).title).toBe("처리됐는지 확인하지 못했어요")
    })
})

describe("who can get a capacity", () => {
    it.each([
        ["active trainer", trainer, true],
        ["suspended trainer", { ...trainer, status: "BANNED", trainerStatus: "SUSPENDED" }, false],
        ["member", member, false],
        ["owner", { ...member, role: "ADMIN" }, false],
        ["unknown status", { ...trainer, status: "UNKNOWN" }, false],
    ] as const)("%s", (_name, account, expected) => {
        expect(canEditCapacity(account)).toBe(expected)
    })
})

describe("decisionOutcome", () => {
    it("names the target when something changed, and claims nothing otherwise", () => {
        expect(decisionOutcome("grantAdmin", true, "곰")).toEqual({ title: "관리자로 바꿨어요", body: "곰" })
        expect(decisionOutcome("suspend", false, "곰").title).toBe("이미 처리된 상태예요")
    })
})

describe("V14 audit states", () => {
    it("labels the role and status pair", () => {
        expect(stateLabel("TRAINER/ACTIVE")).toBe("트레이너 / 이용 중")
        expect(stateLabel("10")).toBe("10")
    })
})

describe("shownAccount", () => {
    const failed = (error: TrainerAdminError) => ({ phase: "failed", error }) as const

    it("prefers the detail response", () => {
        const detail: AccountDetail = { ...member, nickname: "새 이름", links: [] }
        expect(shownAccount({ phase: "ready", data: detail }, member)).toEqual({ account: detail, links: [] })
    })

    it("falls back to the confirmed account when only the detail endpoint is missing", () => {
        expect(shownAccount(failed(new TrainerAdminError("not-found", "HTTP_404")), member)).toBeNull()
        expect(shownAccount(failed(new TrainerAdminError("malformed")), member)).toEqual({ account: member, links: null })
    })

    it("shows nothing while loading, after losing access, for a deleted account or after an unclear decision", () => {
        expect(shownAccount({ phase: "loading" }, member)).toBeNull()
        expect(shownAccount(failed(new TrainerAdminError("forbidden")), member)).toBeNull()
        expect(shownAccount(failed(new TrainerAdminError("not-found", "ACCOUNT_NOT_FOUND")), member)).toBeNull()
        expect(shownAccount(failed(new TrainerAdminError("not-found")), null)).toBeNull()
    })
})
