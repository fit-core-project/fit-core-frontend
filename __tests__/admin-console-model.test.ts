import { describe, expect, it } from "vitest"
import {
    DEFAULT_CREDITS,
    auditActionLabel,
    creditDoneMessage,
    creditKinds,
    creditLabel,
    creditNotice,
    creditReasonError,
    creditRefusedMessage,
    creditRepeatMessage,
    creditTotal,
    endingLinks,
    healthMetrics,
    readCreditAmount,
    todosOf,
} from "@/app/admin/accounts/_lib/consoleModel"
import { CREDIT_MAX, REASON_MAX, type CreditBalance, type CreditRequest } from "@/app/admin/accounts/_lib/creditAdminApi"
import type { Operations } from "@/app/admin/accounts/_lib/operationsApi"
import { TrainerAdminError, type AccountLink } from "@/app/admin/accounts/_lib/trainerAdminApi"

const OPERATIONS: Operations = {
    generatedAt: "2026-12-29T03:00:00.000Z",
    level: "OK",
    aiUsage: { level: "OK", data: { usedCalls: 1200, limitCalls: 10000, usedPercent: 12, warningPercent: 65, criticalPercent: 85 } },
    aiSettlement: { level: "OK", data: { overdueCount: 0, oldestOverdueMinutes: null, overdueAfterMinutes: 10, unknownCount: 0 } },
    memory: { level: "OK", data: { availableMiB: 949, lowSeconds: 0, lowBelowMiB: 400, criticalAfterSeconds: 300 } },
    backup: { level: "OK", data: { lastSucceededAt: "2026-12-28T18:05:00.000Z", ageHours: 8, maxAgeHours: 26, lastRunFailed: false } },
    restoreDrill: {
        level: "OK",
        data: { lastPassedAt: "2026-12-20T02:21:00.000Z", ageDays: 9, maxAgeDays: 30, durationSeconds: 1260, maxDurationSeconds: 3600, lastRunFailed: false },
    },
    membership: {
        level: "OK",
        data: { activeTrainers: 3, activeMemberships: 21, trainersAtCapacity: 0, trainersWithoutCapacity: 0, membersWithMultipleLinks: 0 },
    },
    consentRevision: { level: "OK", data: { noticeVersion: "2026-12-29.2", affectedMemberships: 21, outdatedConsents: 0 } },
    audit: { level: "OK", data: { windowDays: 30, counts: [] } },
}
const metric = (patch: Partial<Operations>, key: string) => healthMetrics({ ...OPERATIONS, ...patch }).find((item) => item.key === key)!

describe("metrics", () => {
    it("names the number and the thresholds that the server sent", () => {
        const usage = metric({}, "aiUsage")
        expect(usage.value).toBe("12%")
        expect(usage.details.join(" ")).toContain("10,000회 중 1,200회")
        expect(usage.details.join(" ")).toContain("65%부터 주의, 85%부터 위험")
    })

    it("does not call a closed paid AI 0%", () => {
        const data = { usedCalls: 0, limitCalls: 0, usedPercent: null, warningPercent: 70, criticalPercent: 90 }
        expect(metric({ aiUsage: { level: "OK", data } }, "aiUsage").value).toBe("닫힘")
    })

    it("says 'cannot check' instead of a number", () => {
        for (const { value, details } of healthMetrics({
            ...OPERATIONS,
            aiUsage: { level: "UNKNOWN", data: null },
            aiSettlement: { level: "UNKNOWN", data: null },
            memory: { level: "UNKNOWN", data: null },
            backup: { level: "UNKNOWN", data: null },
            restoreDrill: { level: "UNKNOWN", data: null },
        })) {
            expect(value).toBe("확인 불가")
            expect(details.join(" ")).toContain("문제가 없다는 뜻은 아니에요")
        }
    })

    it("tells a missing backup from an old one", () => {
        const none = { lastSucceededAt: null, ageHours: null, maxAgeHours: 26, lastRunFailed: true }
        const missing = metric({ backup: { level: "CRITICAL", data: none } }, "backup")
        expect(missing.value).toBe("기록 없음")
        expect(missing.details.join(" ")).toContain("가장 최근 백업은 실패했어요")
        expect(metric({}, "backup").value).toBe("8시간 전")
    })

    it("shows an action it does not know by the server's name", () => {
        expect(auditActionLabel("CAPACITY_CHANGED")).toBe("회원 정원 변경")
        expect(auditActionLabel("TRAINER_GRANTED")).toBe("트레이너 역할 부여")
        expect(auditActionLabel("SOMETHING_NEW")).toBe("SOMETHING_NEW")
    })
})

describe("what to look at now", () => {
    it("is empty when all is fine", () => {
        expect(todosOf(OPERATIONS)).toEqual([])
    })

    it("puts the worst first and people last", () => {
        const todos = todosOf({
            ...OPERATIONS,
            aiUsage: { ...OPERATIONS.aiUsage, level: "WARNING" },
            memory: { level: "UNKNOWN", data: null },
            backup: { ...OPERATIONS.backup, level: "CRITICAL" },
            membership: {
                level: "OK",
                data: { activeTrainers: 3, activeMemberships: 21, trainersAtCapacity: 1, trainersWithoutCapacity: 2, membersWithMultipleLinks: 4 },
            },
        })
        expect(todos.map((todo) => todo.key)).toEqual(["backup", "aiUsage", "memory", "noCapacity", "full", "multiple"])
        expect(todos.map((todo) => todo.level)).toEqual(["CRITICAL", "WARNING", "UNKNOWN", null, null, null])
        expect(todos.find((todo) => todo.key === "noCapacity")).toMatchObject({ text: "정원을 정하지 않은 트레이너 2명", href: "/admin/accounts/trainers" })
    })

    it("does not stay silent when the connections could not be counted", () => {
        expect(todosOf({ ...OPERATIONS, membership: { level: "UNKNOWN", data: null } })).toMatchObject([{ key: "membership", level: "UNKNOWN" }])
    })
})

const balance = (available: number, spent = 0, held = 0, active = true): CreditBalance => ({ active, available, held, spent })

describe("credit amounts", () => {
    it("starts at zero, which is nothing to send", () => {
        expect(DEFAULT_CREDITS).toBe("0")
        expect(readCreditAmount(DEFAULT_CREDITS, "GRANT", 0)).toEqual({ amount: 0 })
    })

    it.each([["15000", 15000], [" 7 ", 7], [String(CREDIT_MAX), CREDIT_MAX]])("reads %j", (text, amount) => {
        expect(readCreditAmount(text, "GRANT", 0)).toEqual({ amount })
    })

    it.each(["", " ", "-1", "+1", "1.5", "1,000", "1e3", "0x10", "１０", "백", String(CREDIT_MAX + 1)])("refuses %j", (text) => {
        expect(readCreditAmount(text, "GRANT", 0)).toHaveProperty("error")
    })

    it("takes back only what is left", () => {
        expect(readCreditAmount("100", "REVOKE", 100)).toEqual({ amount: 100 })
        expect(readCreditAmount("101", "REVOKE", 100)).toEqual({ error: "지금은 100크레딧까지 회수할 수 있어요." })
    })

    it("offers only what the server would accept", () => {
        expect(creditKinds(balance(0))).toEqual(["GRANT"])
        expect(creditKinds(balance(5))).toEqual(["GRANT", "REVOKE"])
        expect(creditKinds(balance(5, 0, 0, false))).toEqual(["REVOKE"])
        expect(creditKinds(balance(0, 5, 0, false))).toEqual([])
    })
})

describe("credit reasons", () => {
    it.each(["1월 운영분", "2027-01-01 시작분 15000", "회원 10명 x 1500", "가".repeat(REASON_MAX)])("accepts %j", (reason) => {
        expect(creditReasonError(reason)).toBeNull()
    })

    it.each(["", "  ", "가".repeat(REASON_MAX + 1)])("refuses %j", (reason) => {
        expect(creditReasonError(reason)).not.toBeNull()
    })

    it.each(["kim@example.invalid", "연락 010-1234-5678", "01012345678", "+82 10 1234 5678", "０１０－１２３４－５６７８", "https://example.invalid", "www.example.invalid"])(
        "keeps contact data out: %j",
        (reason) => {
            expect(creditReasonError(reason)).toBe("사유에 이메일, 전화번호, 링크를 넣지 마세요.")
        },
    )
})

describe("credit wording", () => {
    it.each<[CreditBalance, string, string | null]>([
        [balance(0), "크레딧 없음", "아직 지급한 크레딧이 없어"],
        [balance(0, 90, 10), "크레딧 모두 사용", "남은 크레딧이 없어"],
        [balance(20, 80), "크레딧 20", "20% 이하"],
        [balance(21, 79), "크레딧 21", null],
        [balance(14979, 1, 20), "크레딧 14,979", null],
    ])("%j", (state, label, notice) => {
        expect(creditLabel(state)).toBe(label)
        if (notice === null) expect(creditNotice(state)).toBeNull()
        else expect(creditNotice(state)).toContain(notice)
    })

    it("counts what was granted and not taken back", () => {
        expect(creditTotal(balance(14979, 1, 20))).toBe(15000)
    })

    const request: CreditRequest = { kind: "GRANT", requestId: "0b8f6a52-6c0e-4a3e-9a51-0f1f7b0f9d11", amount: 15000, reason: "1월 운영분" }

    it("does not say 'granted' twice for one request", () => {
        expect(creditDoneMessage(request, { changed: true, balance: balance(15000) }).title).toBe("15,000크레딧을 지급했어요")
        const repeated = creditDoneMessage(request, { changed: false, balance: balance(15000) })
        expect(repeated.title).toBe("15,000크레딧은 이미 지급됐어요")
        expect(repeated.body).toContain("한 번만 처리했어요")
    })

    it("tells an unclear answer from a busy server", () => {
        const unclear = creditRepeatMessage(request, new TrainerAdminError("unreachable"))
        expect(unclear.title).toBe("15,000크레딧이 지급됐는지 확인하지 못했어요")
        expect(unclear.body).toContain("이미 처리됐을 수 있어요")
        const busy = creditRepeatMessage(request, new TrainerAdminError("conflict", "CREDIT_BUSY"))
        expect(busy.title).toBe("아직 15,000크레딧을 지급하지 못했어요")
        for (const { body } of [unclear, busy]) expect(body).toContain("한 번만 처리돼요")
    })

    it("explains a refusal by its code", () => {
        expect(creditRefusedMessage("REVOKE", new TrainerAdminError("conflict", "CREDIT_INSUFFICIENT"))).toEqual({
            title: "크레딧을 회수하지 못했어요",
            body: "회수할 수 있는 크레딧보다 많아요. 사용했거나 처리 중인 크레딧은 회수할 수 없어요.",
        })
        expect(creditRefusedMessage("GRANT", new TrainerAdminError("conflict", "SOMETHING_NEW")).body).toContain("아래 잔액을 확인")
    })
})

describe("connections that a decision ends", () => {
    const link = (status: AccountLink["status"]): AccountLink => ({
        linkId: "l", accountIsTrainer: true, counterpartAccountId: null, counterpartNickname: null, status, activeShareCount: 0, linkedAt: null, endedAt: null,
    })

    it("counts open ones, paused ones too", () => {
        expect(endingLinks([link("ACTIVE"), link("PAUSED"), link("ENDED")])).toBe(2)
        expect(endingLinks([])).toBe(0)
    })

    it("gives no number it is not sure of", () => {
        expect(endingLinks(null)).toBeNull()
        expect(endingLinks([link("ACTIVE"), link("UNKNOWN")])).toBeNull()
    })
})
