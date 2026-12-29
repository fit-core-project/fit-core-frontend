import { describe, expect, it } from "vitest"
import { contextOf, parseCoachAnswer } from "@/app/trainer/help/helpContract"
import { coachBasis, isRoster, mayNeedMember } from "@/app/trainer/help/helpText"

describe("coach answer scope and date", () => {
    it.each(["LOW_ATTENDANCE", "ROSTER_PLATEAU"])("does not put %s under a selected member", (topic) => {
        const reply = parseCoachAnswer({ mode: "LOCAL", topic, period: "THIS_MONTH", answer: "목록" })
        expect(isRoster(reply.topic)).toBe(true)
        expect(mayNeedMember(reply)).toBe(false)
        expect(contextOf(reply)).toEqual({ topic, period: "THIS_MONTH" })
    })
    it.each(["THIS", "NEXT"])("keeps the exact weekday in %s week", (week) => {
        const names = [..."월화수목금토일"]
        for (const [index, day] of ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].entries()) {
            const period = [week, "WEEK", day].join("_")
            const reply = parseCoachAnswer({ mode: "LOCAL", topic: "AGENDA", period, answer: "일정" })
            expect(contextOf(reply)).toEqual({ topic: "AGENDA", period })
            expect(coachBasis(reply)).toBe("PT 일정 · " + (week === "THIS" ? "이번 주 " : "다음 주 ") + names[index] + "요일")
        }
    })
})
