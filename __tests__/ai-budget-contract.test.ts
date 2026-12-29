import { parsePersonaBudget, PERSONAS } from "@/app/admin/sandbox/_lib/sandboxContract"
import { describe, expect, it } from "vitest"
import { formatUsd, percentLevel, summarize } from "@/app/admin/ai-budget/adminBudget"
import { parseAdminBudget, parseMemberBudget } from "@/app/ai-budget/contract"
import { canUse, dayLabel, exhausted, memberLock, remainingLabel } from "@/app/ai-budget/memberBudget"
import { ContractError } from "@/app/trainer/contract"
import { adminAnswer, masterAnswer, memberAnswer, NOW, pool, prepaidAnswer, reservedAnswer, sandboxAnswer } from "./ai-budget-fixtures"

describe("GET /api/trainer/ai-budget/me", () => {
    it("keeps only the contract's fields, in a fixed order", () => {
        const answer = memberAnswer({ email: "someone@example.invalid" })
        const parsed = parseMemberBudget({ ...answer, limits: [...answer.limits].reverse() })
        expect(parsed.limits.map((item) => item.feature)).toEqual(["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT", "IMAGE"])
        expect(parsed).not.toHaveProperty("email")
    })

    const one = (patch: object) => ({ limits: [{ feature: "ROUTINE", limit: 5, used: 2, remaining: 3, ...patch }] })
    it.each<[string, object]>([
        ["a text boolean", { approved: "true" }],
        ["a missing switch", { enabled: undefined }],
        ["a day that does not exist", { dayKst: "2026-02-30" }],
        ["an instant instead of a day", { dayKst: "2026-12-28T15:00:00Z" }],
        ["no limits", { limits: null }],
        ["a limit above the contract's cap", one({ limit: 6 })],
        ["more left than limit minus used", one({ remaining: 4 })],
        ["requests left after overuse", one({ used: 7, remaining: 1 })],
        ["a negative count", one({ used: -1 })],
        ["a fraction", one({ remaining: 1.5 })],
        ["an unknown feature", one({ feature: "VIDEO" })],
        ["the same feature twice", { limits: [...one({}).limits, ...one({}).limits] }],
        ["an empty block reason", { blockReason: "" }],
        ["a missing block reason", { blockReason: undefined }],
    ])("rejects %s", (_, patch) => {
        expect(() => parseMemberBudget(memberAnswer(patch))).toThrow(ContractError)
    })

    it("accepts fewer requests left than limit minus used, because another cap may apply", () => {
        expect(parseMemberBudget(memberAnswer(one({ remaining: 0 }))).limits[0].remaining).toBe(0)
    })

    it("replaces a free-text reason, and it still blocks", () => {
        const parsed = parseMemberBudget(memberAnswer({ blockReason: "someone@example.invalid 확인 필요" }))
        expect(parsed.blockReason).toBe("UNSPECIFIED")
        expect(memberLock(parsed)).toBe("paused")
    })
})

describe("member rules", () => {
    const budget = (patch: object = {}) => parseMemberBudget(memberAnswer(patch))

    it("checks every feature a request uses", () => {
        expect(canUse(budget(), ["DIET"])).toBe(true)
        expect(canUse(budget(), ["DIET", "ROUTINE"])).toBe(true)
        expect(canUse(budget(), ["DIET", "WORKOUT"])).toBe(false)
        expect(exhausted(budget(), ["DIET", "WORKOUT"])).toEqual(["WORKOUT"])
    })

    it("does not unlock when no feature is named, when one is missing, or for images", () => {
        expect(canUse(budget(), [])).toBe(false)
        expect(canUse(budget({ limits: [] }), ["DIET"])).toBe(false)
        expect(canUse(budget(), ["IMAGE"])).toBe(false)
        expect(canUse(budget(), ["DIET", "IMAGE"])).toBe(false)
    })

    it("does not need a trainer connection, and the daily counts still decide", () => {
        const unconnected = budget({ approved: false })
        expect(memberLock(unconnected)).toBeNull()
        expect(canUse(unconnected, ["DIET"])).toBe(true)
        expect(canUse(unconnected, ["WORKOUT"])).toBe(false)
        expect(canUse(unconnected, ["IMAGE"])).toBe(false)
        expect(remainingLabel(unconnected, "ROUTINE")).toBe("3회 남음")
    })

    it.each([
        { enabled: false },
        { approved: false, enabled: false },
        { blockReason: "BUDGET_STOP" },
        { blockReason: "AI_RATE_LIMIT" },
        { approved: false, blockReason: "AI_APPROVAL_REQUIRED" },
    ])("locks everything for %j despite counts left", (patch) => {
        expect(canUse(budget(patch), ["DIET"])).toBe(false)
        expect(remainingLabel(budget(patch), "DIET")).toBe("잠김")
    })

    it("labels counts and the server's Korean day", () => {
        expect(remainingLabel(budget(), "ROUTINE")).toBe("3회 남음")
        expect(remainingLabel(budget(), "WORKOUT")).toBe("오늘은 다 썼어요")
        expect(remainingLabel(budget(), "IMAGE")).toBe("아직 쓸 수 없어요")
        expect(dayLabel("2026-01-05")).toBe("1월 5일")
    })
})

describe("whose counts they are", () => {
    const PAID = ["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT"] as const
    const master = (patch: object = {}) => parseMemberBudget(masterAnswer(patch))
    const row = (used: number, remaining: number) => ({ limits: [{ feature: "ROUTINE", limit: 5, used, remaining }] })

    it("supports all ten isolated members without extending the exemption to a real or legacy account", () => {
        const input = sandboxAnswer({ quotaScope: "SANDBOX_MEMBER", unlimited: true, ...row(19, 5) })
        for (const key of PERSONAS) {
            if (key === "TRAINER") continue
            const member = parsePersonaBudget(input, key)
            expect(canUse(member, ["ROUTINE"])).toBe(true)
            expect(remainingLabel(member, "ROUTINE")).toBe("무제한")
            expect(canUse({ ...member, enabled: false }, ["ROUTINE"])).toBe(false)
        }
        expect(() => parsePersonaBudget(input, "TRAINER")).toThrow()
        expect(() => parsePersonaBudget(input)).toThrow()
        for (const quotaScope of ["SANDBOX", "ACCOUNT"]) {
            expect(parseMemberBudget({ ...input, ...row(5, 0), quotaScope }).unlimited).toBe(false)
        }
    })

    it("only exempts the sandbox trainer when the server explicitly grants it", () => {
        const input = sandboxAnswer({ quotaScope: "SANDBOX_TRAINER", unlimited: true, ...row(16, 5) })
        const trainer = parsePersonaBudget(input, "TRAINER")
        expect(canUse(trainer, ["ROUTINE"])).toBe(true)
        expect(remainingLabel(trainer, "ROUTINE")).toBe("무제한")
        expect(canUse({ ...trainer, blockReason: "AI_RATE_LIMIT" }, ["ROUTINE"])).toBe(false)
        expect(() => parsePersonaBudget(input, "MEMBER_1")).toThrow()
        expect(() => parsePersonaBudget(input)).toThrow()
        expect(parseMemberBudget({ ...input, ...row(5, 0), unlimited: false }).unlimited).toBe(false)
    })

    it("reads the contract's example, where 5 used of 5 leave 5", () => {
        expect(master(row(5, 5))).toMatchObject({ unlimited: true, quotaScope: "MASTER", limits: [{ limit: 5, used: 5, remaining: 5 }] })
        for (const answer of [memberAnswer(row(5, 5)), sandboxAnswer(row(5, 5)), memberAnswer({ ...row(5, 5), unlimited: false, quotaScope: "ACCOUNT" })]) {
            expect(() => parseMemberBudget(answer)).toThrow("remaining")
        }
    })

    it.each([0, 5])("opens every paid feature for the unlimited owner with remaining %i", (remaining) => {
        const budget = master({ limits: masterAnswer().limits.map((item) => ({ ...item, used: item.limit + 1, remaining })) })
        for (const feature of PAID) {
            expect(canUse(budget, [feature])).toBe(true)
            expect(remainingLabel(budget, feature)).toBe("무제한")
        }
        expect(canUse(budget, ["DIET", "WORKOUT"])).toBe(true)
        expect(exhausted(budget, PAID)).toEqual([])
    })

    it.each([{ enabled: false }, { blockReason: "AI_RATE_LIMIT" }, { blockReason: "BUDGET_STOP" }, { blockReason: "SOMETHING_NEW" }])(
        "still locks the unlimited owner for %j",
        (patch) => {
            for (const feature of PAID) {
                expect(canUse(master(patch), [feature])).toBe(false)
                expect(remainingLabel(master(patch), feature)).toBe("잠김")
            }
        },
    )

    it("keeps what is unsupported or not listed closed for the unlimited owner", () => {
        expect(canUse(master(), ["IMAGE"])).toBe(false)
        expect(remainingLabel(master(), "IMAGE")).toBe("아직 쓸 수 없어요")
        expect(canUse(master(), [])).toBe(false)
        expect(canUse(master(row(0, 5)), ["DIET"])).toBe(false)
    })

    it.each<[string, object]>([
        ["an ordinary account", { unlimited: false, quotaScope: "ACCOUNT" }],
        ["a persona", { unlimited: false, quotaScope: "SANDBOX" }],
        ["the owner without the exemption", { unlimited: false, quotaScope: "MASTER" }],
        ["an ordinary account called unlimited", { unlimited: true, quotaScope: "ACCOUNT" }],
        ["a persona called unlimited", { unlimited: true, quotaScope: "SANDBOX" }],
        ["an older server", {}],
    ])("applies the standard counts to %s", (_, patch) => {
        const budget = parseMemberBudget(memberAnswer(patch))
        expect(budget.unlimited).toBe(false)
        expect([canUse(budget, ["DIET"]), canUse(budget, ["WORKOUT"])]).toEqual([true, false])
        expect([remainingLabel(budget, "DIET"), remainingLabel(budget, "WORKOUT")]).toEqual(["9회 남음", "오늘은 다 썼어요"])
    })

    it.each<[string, object]>([
        ["a text boolean", { unlimited: "true" }],
        ["a number", { unlimited: 1 }],
        ["null", { unlimited: null }],
        ["no boolean", { unlimited: undefined }],
        ["an unknown scope", { quotaScope: "OWNER" }],
        ["a scope in small letters", { quotaScope: "master" }],
        ["an empty scope", { quotaScope: null }],
        ["no scope", { quotaScope: undefined }],
        ["a negative count", row(-1, 5)],
        ["a fraction", row(5, 1.5)],
        ["a count as text", { limits: [{ feature: "ROUTINE", limit: 5, used: "5", remaining: 5 }] }],
        ["an unknown feature", { limits: [{ feature: "VIDEO", limit: 5, used: 5, remaining: 5 }] }],
        ["the same feature twice", { limits: [...row(5, 5).limits, ...row(5, 5).limits] }],
    ])("rejects the owner's answer with %s", (_, patch) => {
        expect(() => parseMemberBudget(masterAnswer(patch))).toThrow(ContractError)
    })
})

describe("GET /api/admin/ai-budget", () => {
    it.each([
        ["0E-8", "0.00000000"],
        ["1.5E-7", "0.00000015"],
        ["1E+2", "100"],
        ["12.34", "12.34"],
    ])("reads the BigDecimal text %s", (raw, plain) => {
        expect(parseAdminBudget(adminAnswer({ heldUsd: raw })).heldUsd).toBe(plain)
    })

    it("lets an overrun through instead of hiding the screen", () => {
        expect(parseAdminBudget(adminAnswer({ remainingUsd: "-0.42" })).remainingUsd).toBe("-0.42")
    })

    it("accepts a cycle that is not confirmed yet", () => {
        const parsed = parseAdminBudget(adminAnswer({ enabled: false, state: "OFF", cycleId: null, expiresAt: null, pools: [] }))
        expect(parsed).toMatchObject({ cycleId: null, expiresAt: null, pools: [] })
    })

    it("reads the prepaid mode and keeps the shared amounts as sent", () => {
        expect(parseAdminBudget(prepaidAnswer())).toMatchObject({ mode: "PREPAID", grantUsd: "44.08", remainingUsd: "35.08" })
        expect(() => parseAdminBudget(prepaidAnswer({ pools: [pool("MEMBER")] }))).toThrow(ContractError)
        expect(() => parseAdminBudget(prepaidAnswer({ remainingUsd: 35.08 }))).toThrow(ContractError)
    })

    it("reads the external QA reservation and leaves every other amount as sent", () => {
        const parsed = parseAdminBudget(reservedAnswer())
        expect(parsed).toMatchObject({
            grantUsd: "44.08",
            externalUsd: "5.00",
            externalTestReservationUsd: "5.00",
            committedUsd: "0",
            heldUsd: "1.00",
            remainingUsd: "38.08",
            usedPercent: 13.61,
        })
        expect(parsed.pools.map((item) => [item.limitUsd, item.remainingUsd])).toEqual([
            ["44.08", "38.08"],
            ["44.08", "38.08"],
        ])
    })

    it("does not count the external QA reservation a second time in the percentage", () => {
        expect(summarize(parseAdminBudget(reservedAnswer()), NOW).total).toMatchObject({ percent: 13.7, level: "OK" })
    })

    it("accepts a prepaid answer without the external QA reservation", () => {
        expect(prepaidAnswer()).not.toHaveProperty("externalTestReservationUsd")
        for (const answer of [prepaidAnswer(), prepaidAnswer({ externalTestReservationUsd: null })]) {
            expect(parseAdminBudget(answer).externalTestReservationUsd).toBeNull()
        }
    })

    it.each([5, "-1", "", "$5.00", "soon", false, {}])("rejects the external QA reservation %j", (externalTestReservationUsd) => {
        expect(() => parseAdminBudget(prepaidAnswer({ externalTestReservationUsd }))).toThrow(/externalTestReservationUsd/)
    })

    it("ignores the external QA reservation outside the prepaid mode", () => {
        for (const externalTestReservationUsd of ["5.00", "soon"]) {
            expect(parseAdminBudget(adminAnswer({ externalTestReservationUsd }))).toEqual(parseAdminBudget(adminAnswer()))
        }
    })

    it.each([undefined, null, "FREE"])("reads an answer with mode %s exactly as before", (mode) => {
        expect(parseAdminBudget(adminAnswer({ mode }))).toEqual(parseAdminBudget(adminAnswer()))
        expect(parseAdminBudget(adminAnswer({ mode })).mode).toBeNull()
    })

    it.each<[string, object]>([
        ["a numeric amount", { grantUsd: 100 }],
        ["a formatted amount", { grantUsd: "$1,000.00" }],
        ["a negative cost", { committedUsd: "-1" }],
        ["a text percentage", { usedPercent: "42" }],
        ["a negative percentage", { usedPercent: -1 }],
        ["no percentage", { usedPercent: Number.NaN }],
        ["an unknown state", { state: "PAUSED" }],
        ["an unreadable expiry", { expiresAt: "soon" }],
        ["a missing expiry", { expiresAt: undefined }],
        ["an empty cycle", { cycleId: " " }],
        ["a missing pool while enabled", { pools: [pool("MEMBER")] }],
        ["the same pool twice", { pools: [pool("MEMBER"), pool("MEMBER")] }],
        ["an unknown pool", { pools: [pool("MEMBER"), pool("QA")] }],
    ])("rejects %s", (_, patch) => {
        expect(() => parseAdminBudget(adminAnswer(patch))).toThrow(ContractError)
    })

    it("does not repeat a rejected value in the error", () => {
        expect(() => parseAdminBudget(adminAnswer({ state: "secret-value" }))).toThrow(/^(?!.*secret-value).*state/)
    })
})

describe("owner warnings", () => {
    const summary = (patch: object = {}, now = NOW) => summarize(parseAdminBudget(adminAnswer(patch)), now)

    it.each([
        [69.9, "OK"],
        [70, "WARN"],
        [84.9, "WARN"],
        [85, "LIMIT"],
        [94.9, "LIMIT"],
        [95, "STOP"],
        [130, "STOP"],
    ] as const)("reads %d%% as %s", (percent, level) => {
        expect(percentLevel(percent)).toBe(level)
        expect(summary({ usedPercent: percent }).level).toBe(level)
    })

    it("rounds the percentage up, so what is shown matches the level", () => {
        expect(summary({ usedPercent: 94.96 }).total).toEqual({ label: "전체", percent: 95, level: "STOP" })
        expect(summary({ usedPercent: 0, committedUsd: "0", heldUsd: "0" }).total?.percent).toBe(0)
    })

    it("takes the worse of the server's state and the percentage", () => {
        expect(summary({ usedPercent: 10, state: "LIMIT" }).level).toBe("LIMIT")
        expect(summary({ usedPercent: 96, state: "WARN" }).level).toBe("STOP")
    })

    it("is not fooled by a ratio sent as a percentage", () => {
        expect(summary({ usedPercent: 0.72, committedUsd: "70", heldUsd: "2" }).level).toBe("WARN")
    })

    it("counts reservations, and warns about a full pool while the total looks fine", () => {
        const full = summary({ pools: [pool("MEMBER"), pool("TRAINER", { committedUsd: "5", heldUsd: "4.5" })] })
        expect(full.level).toBe("STOP")
        expect(full.title).toContain("트레이너")
        expect(full.total?.level).toBe("OK")
        expect(summary({ pools: [pool("MEMBER", { limitUsd: "0" }), pool("TRAINER")] }).level).toBe("STOP")
    })

    it("warns about a prepaid budget as a whole, never about one role", () => {
        const prepaid = (patch: object) => summarize(parseAdminBudget(prepaidAnswer(patch)), NOW)
        const pools = [pool("MEMBER", { limitUsd: "44.08", committedUsd: "43" }), pool("TRAINER", { limitUsd: "0" })]
        expect(prepaid({ pools }).level).toBe("OK")
        expect(prepaid({ pools, usedPercent: 85 })).toMatchObject({ level: "OK", title: "선불 공용 예산 · 정상" })
        expect(prepaid({ state: "STOP" }).level).toBe("STOP")
    })

    it.each<[string, object]>([
        ["no cycle", { cycleId: null }],
        ["no expiry", { expiresAt: null }],
        ["a cycle that ends right now", { expiresAt: new Date(NOW).toISOString() }],
        ["a grant of nothing", { grantUsd: "0.00" }],
    ])("treats %s as closed even if the server says it is fine", (_, patch) => {
        expect(summary(patch)).toMatchObject({ level: "OFF", total: null })
    })

    it("treats a disabled or contradictory answer as closed but keeps the usage visible", () => {
        expect(summary({ enabled: false, state: "STOP" })).toMatchObject({ level: "OFF", total: { level: "STOP" } })
        expect(summary({ state: "OFF" }).level).toBe("OFF")
        expect(summary({ blockReason: "PRICE_UNKNOWN" }).level).toBe("OFF")
        expect(summary({ state: "LIMIT", blockReason: "HIGH_COST" }).level).toBe("LIMIT")
    })

    it.each([
        ["20.001", "up", "$20.01"],
        ["50.499", "down", "$50.49"],
        ["4.67", "up", "$4.67"],
        ["-0.421", "down", "-$0.43"],
        ["-0.00", "down", "$0.00"],
        ["0.00000000", "up", "$0.00"],
        ["1234.5", "down", "$1,234.50"],
    ] as const)("formats %s rounded %s as %s", (value, round, text) => {
        expect(formatUsd(value, round)).toBe(text)
    })
})
