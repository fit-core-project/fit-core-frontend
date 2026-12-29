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

    it.each(["AI_APPROVAL_REQUIRED", "AI_RATE_LIMIT", "AI_PAID_UNAVAILABLE"])("handles a late %s without retrying", (code) => {
        const error = { response: { data: { code, message: "PRIVATE" } } }
        const kind = classifyGenerateError(error)
        expect(kind).toBe(aiBlock(error))
        expect(generateErrorCopy(kind).retryable).toBe(false)
        expect(aiErrorMessage(error, "parse")).toContain("직접 기록")
        expect(aiErrorMessage(error, "chat")).not.toContain("PRIVATE")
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
