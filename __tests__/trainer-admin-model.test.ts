import { describe, expect, it } from "vitest"
import { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import {
    DECISION,
    EMPTY_APPLICATION,
    EMPTY_AUDIT_FILTER,
    EMPTY_SEARCH,
    applicantReason,
    availableActions,
    buildAccountSearch,
    buildAuditFilter,
    failureMessage,
    formatDateTime,
    labelOf,
    stateLabel,
    validateApplication,
    writeFailureMessage,
} from "@/app/admin/accounts/_lib/trainerAdminModel"

describe("availableActions", () => {
    it.each([
        ["active member", { role: "MEMBER", status: "ACTIVE", trainerStatus: null }, ["suspend"]],
        ["active trainer", { role: "TRAINER", status: "ACTIVE", trainerStatus: "APPROVED" }, ["revoke", "suspend"]],
        ["revoked trainer", { role: "MEMBER", status: "ACTIVE", trainerStatus: "REVOKED" }, ["suspend"]],
        ["suspended account", { role: "MEMBER", status: "BANNED", trainerStatus: "SUSPENDED" }, ["restore"]],
        ["sleeping account", { role: "MEMBER", status: "SLEEP", trainerStatus: null }, []],
        ["owner", { role: "ADMIN", status: "ACTIVE", trainerStatus: null }, []],
        ["unknown role", { role: "UNKNOWN", status: "ACTIVE", trainerStatus: "APPROVED" }, []],
        ["unknown status", { role: "MEMBER", status: "UNKNOWN", trainerStatus: null }, []],
    ] as const)("%s", (_name, account, expected) => {
        expect(availableActions(account)).toEqual(expected)
    })

    it("has no decision that grants admin", () => {
        expect(Object.keys(DECISION).sort()).toEqual(["approve", "reject", "restore", "revoke", "suspend"])
    })
})

describe("buildAccountSearch", () => {
    it("leaves out empty filters and a blank query", () => {
        expect(buildAccountSearch({ ...EMPTY_SEARCH, query: "   " })).toEqual({ search: { page: 0 } })
    })

    it("trims the query and starts at the first page", () => {
        expect(buildAccountSearch({ queryType: "NICKNAME_PREFIX", query: " 곰 ", role: "MEMBER", status: "ACTIVE" })).toEqual({
            search: { page: 0, queryType: "NICKNAME_PREFIX", query: "곰", role: "MEMBER", status: "ACTIVE" },
        })
    })

    it("needs a whole address for an exact email search", () => {
        expect(buildAccountSearch({ ...EMPTY_SEARCH, queryType: "EMAIL_EXACT", query: "bear" })).toHaveProperty("error")
        expect(buildAccountSearch({ ...EMPTY_SEARCH, queryType: "EMAIL_EXACT", query: "bear@example.invalid" })).toHaveProperty("search")
    })
})

describe("buildAuditFilter", () => {
    it("turns Korean days into UTC and includes the whole end day", () => {
        expect(buildAuditFilter({ ...EMPTY_AUDIT_FILTER, fromDay: "2026-12-28", toDay: "2026-12-28" })).toEqual({
            filter: { from: "2026-12-27T15:00:00.000Z", to: "2026-12-28T14:59:59.999Z" },
        })
    })

    it("rejects a reversed range and a malformed target", () => {
        expect(buildAuditFilter({ ...EMPTY_AUDIT_FILTER, fromDay: "2026-12-29", toDay: "2026-12-28" })).toMatchObject({ field: "range" })
        expect(buildAuditFilter({ ...EMPTY_AUDIT_FILTER, targetId: "a/b" })).toMatchObject({ field: "targetId" })
    })

    it("sends nothing for an empty form", () => {
        expect(buildAuditFilter(EMPTY_AUDIT_FILTER)).toEqual({ filter: {} })
    })
})

describe("validateApplication", () => {
    const valid = { displayName: "곰트레이너", introduction: "", confirmed: true }

    it("accepts a plain application", () => {
        expect(validateApplication(valid)).toEqual({})
    })

    it("starts unconfirmed and says what is missing", () => {
        expect(EMPTY_APPLICATION.confirmed).toBe(false)
        expect(Object.keys(validateApplication(EMPTY_APPLICATION)).sort()).toEqual(["confirmed", "displayName"])
    })

    it.each(["인증 트레이너", "공인곰", "핏코어 공식", "관리자", "공식".normalize("NFD")])("refuses the reserved name %s", (displayName) => {
        expect(validateApplication({ ...valid, displayName })).toHaveProperty("displayName")
    })

    it.each([
        ["곰", true],
        [" 곰 ", true],
        ["곰곰", false],
        ["곰".repeat(30), false],
        ["곰".repeat(31), true],
    ])("checks the length of %j after trimming", (displayName, refused) => {
        expect("displayName" in validateApplication({ ...valid, displayName })).toBe(refused)
    })

    it("limits the introduction to 300 characters", () => {
        expect(validateApplication({ ...valid, introduction: "가".repeat(300) })).toEqual({})
        expect(validateApplication({ ...valid, introduction: "가".repeat(301) })).toHaveProperty("introduction")
    })
})

describe("wording", () => {
    it("shows Korean time on any device", () => {
        const text = formatDateTime("2026-12-27T15:30:00.000Z")
        expect(text).toContain("28")
        expect(text).toContain("00:30")
        expect(formatDateTime(null)).toBe("확인 필요")
    })

    it("labels unknown values as unconfirmed", () => {
        expect(labelOf({ A: "가" }, "A")).toBe("가")
        expect(labelOf({ A: "가" }, "UNKNOWN")).toBe("확인 필요")
        expect(labelOf({ A: "가" }, null)).toBe("없음")
    })

    it("labels combined audit states", () => {
        expect(stateLabel("BANNED/SUSPENDED")).toBe("정지 / 일시 정지")
        expect(stateLabel("NEW_STATE")).toBe("NEW_STATE")
        expect(stateLabel(null)).toBe("기록 없음")
    })

    it("does not tell an applicant they are a security risk", () => {
        expect(applicantReason("SECURITY_RISK")).toBe(applicantReason("OTHER"))
        expect(applicantReason("INCOMPLETE_APPLICATION")).not.toBe(applicantReason("OTHER"))
    })

    it("words known codes and falls back to the kind", () => {
        expect(failureMessage(new TrainerAdminError("conflict", "SELF_ACTION_FORBIDDEN")).title).toBe("본인 계정에는 할 수 없어요")
        expect(failureMessage(new TrainerAdminError("conflict", "SOMETHING_NEW"))).toEqual(failureMessage(new TrainerAdminError("conflict")))
    })

    it("never reports a lost reply as a plain failure", () => {
        for (const kind of ["unreachable", "server", "malformed"] as const) {
            expect(writeFailureMessage(new TrainerAdminError(kind)).title).toBe("처리됐는지 확인하지 못했어요")
        }
        expect(writeFailureMessage(new TrainerAdminError("invalid")).title).toBe("입력을 확인하세요")
    })
})
