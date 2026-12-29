import { describe, expect, it } from "vitest"
import { AiAccessError } from "@/lib/axios/paidAccess"
import type { DietLogRequest, DietLogResponse } from "@/types/project"
import { matchedRequestCount, sameDietLogs } from "@/utils/dietSaveCheck"
import { aiCountNote, requestOutcome } from "@/utils/requestOutcome"

const http = (status: number, code?: string) => ({ response: { status, data: { code } } })

describe("requestOutcome", () => {
    it("knows that only a request stopped at the gate was never sent", () => {
        expect(requestOutcome(new AiAccessError("paidUnavailable"))).toBe("notSent")
        expect(requestOutcome(new AiAccessError("dailyLimit"))).toBe("notSent")
    })

    it.each([http(400), http(401), http(403), http(422), http(429), http(429, "AI_RATE_LIMIT"), http(503, "AI_PAID_UNAVAILABLE")])(
        "takes the server's no for an answer: %j",
        (error) => expect(requestOutcome(error)).toBe("refused"),
    )

    it.each<[string, unknown]>([
        ["a client timeout", { code: "ECONNABORTED" }],
        ["a lost connection", { code: "ERR_NETWORK", request: {} }],
        ["a cancel", { code: "ERR_CANCELED" }],
        ["408", http(408)],
        ["500", http(500)],
        ["504", http(504)],
        ["an unreadable answer", new Error("[Runtime Guard] broken")],
        ["nothing", null],
    ])("does not guess after %s", (_, error) => {
        expect(requestOutcome(error)).toBe("unknown")
    })

    it("claims a free request only for one that was not sent, and never a charge", () => {
        expect(aiCountNote("notSent")).toContain("줄지 않았어요")
        expect(aiCountNote("refused")).toBeNull()
        const unknown = aiCountNote("unknown")
        expect(unknown).toContain("포함됐을 수 있어요")
        for (const note of [unknown, aiCountNote("notSent")]) expect(note).not.toMatch(/\$|USD|결제|승인|트레이너|회원/)
    })
})

describe("diet rows that may be the lost save", () => {
    const request = (foodName: string, mealType: string | null = "lunch"): DietLogRequest => ({ logDate: "2026-12-29", foodName, mealType, source: "ai" })
    const item = (id: string, foodName: string, mealType: string | null = "lunch"): DietLogResponse => ({
        id,
        foodName,
        mealType,
        logDate: "2026-12-29",
        kcal: 100,
        source: "ai",
    })

    it("compares food and meal, not the kcal the server recomputes", () => {
        const items = [item("1", " 김치  찌개 "), item("2", "김치 찌개", "dinner"), item("3", "밥")]
        expect(sameDietLogs([request("김치 찌개")], items).map(({ id }) => id)).toEqual(["1"])
        expect(sameDietLogs([request("김치 찌개", null)], items).map(({ id }) => id)).toEqual(["1", "2"])
        expect(sameDietLogs([request("국")], items)).toEqual([])
    })

    it("counts the sent rows that have a match", () => {
        expect(matchedRequestCount([request("밥"), request("국")], [item("1", "밥"), item("2", "밥")])).toBe(1)
    })
})
