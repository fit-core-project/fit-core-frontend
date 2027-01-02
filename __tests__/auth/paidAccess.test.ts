import { describe, expect, it } from "vitest"
import { aiBlock, AiAccessError, requireAllowance } from "@/lib/axios/paidAccess"
import { getKstToday } from "@/utils/date"
import { aiErrorMessage } from "@/utils/aiRequestError"
import { classifyGenerateError, generateErrorCopy } from "@/utils/displayLabels"

const routine = "/api/routines/generate"
const allowance = () => ({
    approved: true, enabled: true, dayKst: getKstToday(), blockReason: null,
    limits: [{ feature: "ROUTINE", limit: 5, used: 2, remaining: 3 }],
})

const refusal = (patch: object) => {
    try {
        requireAllowance(routine, { ...allowance(), ...patch })
    } catch (error) {
        return aiBlock(error)
    }
}

describe("AI access before a payload leaves the device", () => {
    it.each([
        [routine, "ROUTINE"], ["/api/ai/generate-routine", "ROUTINE"], ["/api/ai/parse-diet", "DIET"],
        ["/api/ai/parse-log", "WORKOUT"], ["/api/ai/stt", "WORKOUT"], ["/api/ai/supplement-chat", "SUPPLEMENT"],
    ])("requires the matching feature for %s", (url, feature) => {
        const data = allowance()
        data.limits[0].feature = feature
        expect(() => requireAllowance(url, data)).not.toThrow()
        data.limits[0].feature = "OTHER"
        expect(() => requireAllowance(url, data)).toThrow(AiAccessError)
    })

    it("does not ask for a trainer's approval", () => {
        expect(() => requireAllowance(routine, { ...allowance(), approved: false })).not.toThrow()
    })

    it.each([
        [{ enabled: false }, "paidUnavailable"],
        [{ blockReason: "BUDGET_STOP" }, "paidUnavailable"],
        [{ blockReason: "SOMETHING_NEW" }, "paidUnavailable"],
        [{ approved: false, blockReason: "AI_APPROVAL_REQUIRED" }, "paidUnavailable"],
        [{ blockReason: "AI_RATE_LIMIT" }, "dailyLimit"],
        [{ limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining: 0 }] }, "dailyLimit"],
    ])("still enforces the server's answer for %j", (patch, reason) => {
        for (const approved of [true, false]) expect(refusal({ approved, ...patch })).toBe(reason)
    })

    it.each([
        { enabled: false }, { blockReason: "UNVERIFIED" }, { approved: "true" }, { approved: undefined }, { enabled: "true" },
        { blockReason: undefined }, { dayKst: "2000-01-01" }, { limits: [] }, { limits: [...allowance().limits, ...allowance().limits] },
        { limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining: 0 }] },
        { limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining: 2 }] },
    ])("denies inactive, stale or inconsistent data %#", (patch) => {
        expect(() => requireAllowance(routine, { ...allowance(), ...patch })).toThrow(AiAccessError)
    })

    describe("for the unlimited owner", () => {
        const PATHS = [
            [routine, "ROUTINE"], ["/api/ai/generate-routine", "ROUTINE"], ["/api/ai/parse-diet", "DIET"],
            ["/api/ai/parse-log", "WORKOUT"], ["/api/ai/stt", "WORKOUT"], ["/api/ai/supplement-chat", "SUPPLEMENT"],
        ]
        const spent = (feature: string, remaining: number) => ({ limits: [{ feature, limit: 5, used: 5, remaining }] })
        const master = { unlimited: true, quotaScope: "MASTER" }

        it.each(PATHS)("does not count requests for %s", (url, feature) => {
            for (const remaining of [0, 5]) {
                expect(() => requireAllowance(url, { ...allowance(), ...master, ...spent(feature, remaining) })).not.toThrow()
            }
        })

        it.each([
            [{ blockReason: "AI_RATE_LIMIT" }, "dailyLimit"],
            [{ blockReason: "BUDGET_STOP" }, "paidUnavailable"],
            [{ enabled: false }, "paidUnavailable"],
            [{ dayKst: "2000-01-01" }, "paidUnavailable"],
            [{ limits: [] }, "paidUnavailable"],
            [{ unlimited: "true" }, "paidUnavailable"],
            [{ quotaScope: undefined }, "paidUnavailable"],
        ])("keeps every other block: %j", (patch, reason) => {
            expect(refusal({ ...master, ...spent("ROUTINE", 5), ...patch })).toBe(reason)
        })

        it.each([
            ["ACCOUNT", "dailyLimit"],
            // A removed test role: an answer about it says nothing about this account.
            ["SANDBOX", "paidUnavailable"],
        ])("does not extend to %s", (quotaScope, reason) => {
            for (const unlimited of [true, false]) expect(refusal({ unlimited, quotaScope, ...spent("ROUTINE", 0) })).toBe(reason)
        })
    })

    it("does not blame the account's own counts for a limit that may be the whole service's", () => {
        const late = aiErrorMessage({ response: { status: 429, data: { code: "AI_RATE_LIMIT" } } }, "chat")
        expect(late).toBe("지금은 AI 이용 한도에 도달해 요청할 수 없어요.")
    })

    it.each(["AI_APPROVAL_REQUIRED", "AI_RATE_LIMIT", "AI_PAID_UNAVAILABLE"])("handles a late %s without retrying", (code) => {
        const error = { response: { data: { code, message: "PRIVATE" } } }
        const kind = classifyGenerateError(error)
        expect(kind).toBe(aiBlock(error))
        expect(generateErrorCopy(kind).retryable).toBe(false)
        expect(aiErrorMessage(error, "parse")).toContain("직접 기록")
        expect(aiErrorMessage(error, "chat")).not.toContain("PRIVATE")
    })

    describe("for a member, whose counts the server keeps to itself", () => {
        const withheld = { limits: [], unlimited: false, quotaScope: "ACCOUNT" }

        it.each([routine, "/api/ai/generate-routine", "/api/ai/parse-diet", "/api/ai/parse-log", "/api/ai/stt", "/api/ai/supplement-chat"])("opens %s", (url) => {
            expect(() => requireAllowance(url, { ...allowance(), ...withheld })).not.toThrow()
        })

        it.each([
            [{ blockReason: "AI_TRAINER_REQUIRED" }, "trainerRequired"],
            [{ blockReason: "AI_CREDIT_EXHAUSTED" }, "creditExhausted"],
            [{ blockReason: "AI_RATE_LIMIT" }, "dailyLimit"],
            [{ blockReason: "SOMETHING_NEW" }, "paidUnavailable"],
            [{ enabled: false }, "paidUnavailable"],
            [{ dayKst: "2000-01-01" }, "paidUnavailable"],
            // An empty list means "withheld" only where the contract says so.
            [{ quotaScope: undefined, unlimited: undefined }, "paidUnavailable"],
            [{ quotaScope: "SANDBOX" }, "paidUnavailable"],
        ])("stays closed for %j", (patch, reason) => {
            expect(refusal({ ...withheld, ...patch })).toBe(reason)
        })

        it.each([
            ["AI_TRAINER_REQUIRED", 403, "트레이너와 연결"],
            ["AI_CREDIT_EXHAUSTED", 429, "공동 AI 이용량이 부족"],
        ])("explains a late %s without a number and offers no retry", (code, status, words) => {
            const error = { response: { status, data: { code, message: "PRIVATE 1234" } } }
            const { title, description, retryable } = generateErrorCopy(classifyGenerateError(error))
            expect(retryable).toBe(false)
            for (const text of [description, aiErrorMessage(error, "parse"), aiErrorMessage(error, "chat"), aiErrorMessage(error, "stt")]) {
                expect(text).toContain(words)
                expect(`${title} ${text}`).not.toMatch(/\d|PRIVATE/)
            }
        })
    })

    it("sends nobody to a trainer when an older server still answers AI_APPROVAL_REQUIRED", () => {
        const error = { response: { status: 403, data: { code: "AI_APPROVAL_REQUIRED" } } }
        const { title, description } = generateErrorCopy(classifyGenerateError(error))
        expect(aiBlock(error)).toBe("paidUnavailable")
        for (const text of [title, description, aiErrorMessage(error, "parse"), aiErrorMessage(error, "chat"), aiErrorMessage(error, "stt")]) {
            expect(text).not.toMatch(/승인|트레이너|회원/)
        }
    })
})
