import { describe, expect, it } from "vitest"
import { parsePlayerProgress } from "@/utils/activeWorkout"
import { addDays, koreanDay, kstDayOf } from "@/utils/date"
import { clockAfterSet, LONG_BREAK_MS, type WorkoutClock, workoutDateFor, workoutDayChoice, workoutDurationMin } from "@/utils/workoutClock"
import { goAbroad } from "../abroad"

goAbroad()

/** A moment by the Korean clock, whatever the timezone of this machine. */
const kst = (text: string) => Date.parse(`${text.replace(" ", "T")}:00+09:00`)
const MIN = 60_000
const started = (at: string): WorkoutClock => ({ startedAt: kst(at), awayMs: 0, last: null })

describe("the day of a workout", () => {
    it("is the day it began when it ends after midnight: 23:50 to 00:10", () => {
        const start = kst("2026-12-28 23:50")
        const end = kst("2026-12-29 00:10")
        expect(workoutDayChoice(start, end)).toEqual({ startDay: "2026-12-28", today: "2026-12-29" })
        expect(workoutDateFor(start, false, end)).toBe("2026-12-28")
        expect(workoutDateFor(start, true, end)).toBe("2026-12-29")
    })

    it.each([
        ["one minute before midnight", "2026-12-28 23:59", false],
        ["at midnight", "2026-12-29 00:00", true],
    ])("asks only once the Korean day changed: %s", (_, end, asks) => {
        expect(workoutDayChoice(kst("2026-12-28 22:00"), kst(end)) !== null).toBe(asks)
    })

    it("follows the Korean day, not the UTC day", () => {
        // 08:50 and 09:10 in Korea are two different days in UTC.
        expect(workoutDayChoice(kst("2026-12-29 08:50"), kst("2026-12-29 09:10"))).toBeNull()
        expect(kstDayOf(kst("2026-12-29 00:00"))).toBe("2026-12-29")
    })

    it("crosses a year, and never offers today for a clock that went back", () => {
        expect(workoutDayChoice(kst("2026-12-31 23:50"), kst("2027-01-01 00:10"))).toEqual({ startDay: "2026-12-31", today: "2027-01-01" })
        expect(workoutDateFor(kst("2026-12-30 00:10"), false, kst("2026-12-29 23:50"))).toBe("2026-12-29")
    })

    it("names and counts calendar days", () => {
        expect(koreanDay("2026-12-08")).toBe("12월 8일")
        expect([addDays("2026-12-31", 1), addDays("2027-01-01", -1), addDays("2028-03-01", -1)]).toEqual(["2027-01-01", "2026-12-31", "2028-02-29"])
    })
})

describe("the length of a workout", () => {
    it("runs through midnight", () => {
        const clock = clockAfterSet(started("2026-12-28 23:50"), "0-0", 0, kst("2026-12-29 00:05"))
        expect(workoutDurationMin(clock, kst("2026-12-29 00:10"))).toBe(20)
    })

    it("leaves out the night when it is continued the next day", () => {
        let clock = clockAfterSet(started("2026-12-28 21:00"), "0-0", 0, kst("2026-12-28 21:20"))
        clock = clockAfterSet(clock, "0-1", 1, kst("2026-12-29 07:00"))
        expect(workoutDurationMin(clock, kst("2026-12-29 07:15"))).toBe(35)
    })

    it("ends with the last set when it is only saved the next day", () => {
        const clock = clockAfterSet(started("2026-12-28 21:00"), "0-0", 0, kst("2026-12-28 21:40"))
        expect(workoutDurationMin(clock, kst("2026-12-29 07:00"))).toBe(40)
    })

    it("begins with the first set when the player was only left open", () => {
        const clock = clockAfterSet(started("2026-12-28 21:00"), "0-0", 0, kst("2026-12-29 07:00"))
        expect(kstDayOf(clock.startedAt)).toBe("2026-12-29")
        expect(clock.awayMs).toBe(0)
    })

    it("counts a long rest that is no break", () => {
        const start = kst("2026-12-29 10:00")
        const clock = clockAfterSet({ startedAt: start, awayMs: 0, last: { key: "0-0", at: start } }, "0-1", 1, start + LONG_BREAK_MS)
        expect(workoutDurationMin(clock, start + LONG_BREAK_MS + 5 * MIN)).toBe(65)
    })

    it("survives a reload, and older progress without it still opens", () => {
        const raw = { routineId: "r", checkedSets: ["0-0"], actuals: {}, startedAt: 5, rest: null }
        expect(parsePlayerProgress(JSON.stringify({ ...raw, awayMs: 9, last: { key: "0-0", at: 7 } }))).toEqual({ ...raw, awayMs: 9, last: { key: "0-0", at: 7 } })
        expect(parsePlayerProgress(JSON.stringify({ ...raw, awayMs: -1, last: { key: 1, at: "x" } }))).toEqual(raw)
        expect(parsePlayerProgress(JSON.stringify(raw))).toEqual(raw)
    })
})
