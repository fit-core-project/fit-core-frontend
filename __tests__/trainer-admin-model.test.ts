import { describe, expect, it } from "vitest"
import { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import {
    DECISION,
    EMPTY_AUDIT_FILTER,
    EMPTY_SEARCH,
    ROLE_ACTIONS,
    actionsNote,
    availableActions,
    buildAccountSearch,
    buildAuditFilter,
    decisionEffects,
    decisionFailureMessage,
    failureMessage,
    formatDateTime,
    labelOf,
    searchConditions,
    stateLabel,
    trainerRestore,
    writeFailureMessage,
} from "@/app/admin/accounts/_lib/trainerAdminModel"

const OWNER = { accountId: "owner-1", owner: true }
const ADMIN = { accountId: "admin-1", owner: false }
const target = { accountId: "account-1", role: "MEMBER", status: "ACTIVE", owner: false } as const

describe("availableActions", () => {
    it.each([
        ["active member", target, ["grant", "grantAdmin", "suspend"], ["suspend"]],
        ["active trainer", { ...target, role: "TRAINER" }, ["grantAdmin", "demote", "suspend"], ["suspend"]],
        ["another admin", { ...target, role: "ADMIN" }, ["grant", "demote", "suspend"], []],
        ["suspended member", { ...target, status: "BANNED" }, ["restore"], ["restore"]],
        ["suspended admin", { ...target, role: "ADMIN", status: "BANNED" }, ["restore"], []],
        ["sleeping account", { ...target, status: "SLEEP" }, [], []],
        ["the owner", { ...target, role: "ADMIN", owner: true }, [], []],
        ["an owner shown as a member", { ...target, owner: true }, [], []],
        ["unconfirmed ownership", { ...target, owner: null }, [], []],
        ["unknown role", { ...target, role: "UNKNOWN" }, [], []],
        ["unknown status", { ...target, status: "UNKNOWN" }, [], []],
    ] as const)("%s", (_name, account, forOwner, forAdmin) => {
        expect(availableActions(OWNER, account)).toEqual(forOwner)
        expect(availableActions(ADMIN, account)).toEqual(forAdmin)
    })

    it("offers nothing on the own account, whatever the server says about it", () => {
        for (const role of ["MEMBER", "TRAINER", "ADMIN"] as const) {
            expect(availableActions(OWNER, { ...target, accountId: "OWNER-1", role })).toEqual([])
            expect(availableActions(ADMIN, { ...target, accountId: "admin-1", role })).toEqual([])
        }
    })

    it("offers nothing to a login that cannot be read", () => {
        expect(availableActions({ accountId: null, owner: true }, target)).toEqual([])
    })

    it("has no decision about ownership or applications", () => {
        expect(Object.keys(DECISION).sort()).toEqual(["demote", "grant", "grantAdmin", "restore", "suspend"])
    })
})

describe("actionsNote", () => {
    it("says who may do it instead", () => {
        expect(actionsNote(OWNER, target)).toBeNull()
        expect(actionsNote(ADMIN, target)).toBe("역할은 소유자만 바꿀 수 있어요.")
        expect(actionsNote(ADMIN, { ...target, role: "ADMIN" })).toBe("관리자 계정의 역할과 상태는 소유자만 바꿀 수 있어요.")
        expect(actionsNote(ADMIN, { ...target, role: "ADMIN", owner: true })).toBe("소유자 계정의 역할과 상태는 바꿀 수 없어요.")
        expect(actionsNote(ADMIN, { ...target, accountId: "admin-1", role: "ADMIN" })).toBe("본인 계정의 역할과 상태는 바꿀 수 없어요.")
        expect(actionsNote(OWNER, { ...target, owner: null })).toContain("확인하지 못해")
        expect(actionsNote(OWNER, { ...target, status: "SLEEP" })).toBe("지금 상태에서는 할 수 있는 작업이 없어요.")
    })
})

describe("decisionEffects", () => {
    it("says what an admin can do, and that the power goes away with the role", () => {
        expect(decisionEffects("grantAdmin", "MEMBER").join(" ")).toMatch(/정지하거나 복구.*소유자만/)
        for (const kind of ["grant", "demote"] as const) {
            expect(decisionEffects(kind, "ADMIN")[0]).toContain("관리자 기능을 바로 쓸 수 없어요")
            expect(decisionEffects(kind, "MEMBER")).toBe(DECISION[kind].effects)
        }
    })

    it("warns before every role change that the login, consents, links and sharing end", () => {
        for (const from of ["MEMBER", "TRAINER", "ADMIN", "UNKNOWN"] as const) {
            for (const kind of ROLE_ACTIONS) expect(decisionEffects(kind, from).join(" ")).toMatch(/로그아웃되고 기존 동의, 연결, 공유가 모두 끝나요/)
        }
    })
})

describe("suspending and restoring an admin", () => {
    it("says both times that the admin role does not come back", () => {
        for (const kind of ["suspend", "restore"] as const) {
            expect(decisionEffects(kind, "ADMIN")[0]).toMatch(/관리자 역할은 돌아오지 않고 일반 회원/)
            expect(decisionEffects(kind, "ADMIN").slice(1)).toEqual(DECISION[kind].effects)
            expect(decisionEffects(kind, "TRAINER")).toBe(DECISION[kind].effects)
        }
    })
})

describe("trainerRestore", () => {
    it("lets only the owner leave the trainer role out, and never offers it for an admin", () => {
        const trainers = [
            { role: "TRAINER", trainerStatus: "SUSPENDED" },
            { role: "TRAINER", trainerStatus: null },
            { role: "MEMBER", trainerStatus: "SUSPENDED" },
        ] as const
        for (const account of trainers) {
            expect(trainerRestore(OWNER, account)).toBe("choice")
            expect(trainerRestore(ADMIN, account)).toBe("always")
        }
        expect(trainerRestore(OWNER, { role: "MEMBER", trainerStatus: null })).toBe("none")
        expect(trainerRestore(OWNER, { role: "ADMIN", trainerStatus: "SUSPENDED" })).toBe("none")
    })
})

describe("searchConditions", () => {
    it("names what limits the list, without repeating an email", () => {
        expect(searchConditions({ page: 2 })).toEqual([])
        expect(searchConditions({ page: 0, queryType: "NICKNAME_PREFIX", query: "곰", role: "ADMIN", status: "BANNED" })).toEqual(['닉네임 "곰"', "관리자", "정지"])
        expect(searchConditions({ page: 0, queryType: "EMAIL_EXACT", query: "bear@example.invalid" }).join()).not.toContain("bear")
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

    it("does not ask for input that a refused role change never had", () => {
        for (const kind of ["grant", "grantAdmin", "demote"] as const) {
            expect(decisionFailureMessage(kind, new TrainerAdminError("invalid")).title).toBe("역할을 바꾸지 못했어요")
        }
        expect(decisionFailureMessage("suspend", new TrainerAdminError("invalid")).title).toBe("입력을 확인하세요")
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
