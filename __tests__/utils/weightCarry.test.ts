import { describe, expect, it } from "vitest"
import type { RoutineBlock } from "@/types/routine"
import { type ActualSet, parsePlayerProgress } from "@/utils/activeWorkout"
import { acceptDigits, readReps, readWeight } from "@/utils/numberEntry"
import { recarryWeights, withWeight } from "@/utils/weightCarry"
import { actualFor, buildSetsPayload } from "@/utils/workoutSets"

const blockOf = (...targets: (number | null)[]) =>
    ({
        order: 1,
        exerciseId: "bench",
        exerciseName: "벤치프레스",
        exerciseRationale: "",
        prescription: targets.map((targetWeightKg, i) => ({ setIndex: i + 1, setType: "working", targetReps: 8, targetWeightKg, targetRir: 2, targetRestSec: 90 })),
    }) as unknown as RoutineBlock

/** The sets of one exercise the way the player changes them. */
function workout(block: RoutineBlock) {
    let actuals: Record<string, ActualSet> = {}
    const done = new Set<string>()
    const again = () => (actuals = recarryWeights(block, 0, done, actuals))
    return {
        type: (set: number, kg: number | null) => {
            actuals = { ...actuals, [`0-${set - 1}`]: withWeight(actualFor(actuals, block, 0, set - 1), kg) }
            if (done.has(`0-${set - 1}`)) again()
        },
        change: (set: number, patch: Partial<ActualSet>) => (actuals = { ...actuals, [`0-${set - 1}`]: { ...actualFor(actuals, block, 0, set - 1), ...patch } }),
        complete: (set: number) => {
            done.add(`0-${set - 1}`)
            again()
        },
        cancel: (set: number) => {
            done.delete(`0-${set - 1}`)
            again()
        },
        reload: () => {
            const raw = JSON.stringify({ routineId: "r", checkedSets: [...done], actuals, startedAt: 1, rest: null })
            actuals = parsePlayerProgress(raw)!.actuals
        },
        weights: () => block.prescription.map((_, i) => actualFor(actuals, block, 0, i).weightKg),
        set: (set: number) => actualFor(actuals, block, 0, set - 1),
        entries: () => actuals,
        payload: () => buildSetsPayload([block], done, actuals, 8),
        repeat: again,
    }
}

describe("copying a weight to the next sets", () => {
    it("corrects every copy: 60kg × 3, 80 by mistake, cancelled, then 70", () => {
        const w = workout(blockOf(60, 60, 60))
        w.type(1, 80)
        w.complete(1)
        expect(w.weights()).toEqual([80, 80, 80])
        w.cancel(1)
        expect(w.weights()).toEqual([80, 60, 60])
        w.type(1, 70)
        w.complete(1)
        expect(w.weights()).toEqual([70, 70, 70])
    })

    it("does the same when the done set is corrected in place", () => {
        const w = workout(blockOf(60, 60, 60))
        w.type(1, 80)
        w.complete(1)
        w.type(1, 70)
        expect(w.weights()).toEqual([70, 70, 70])
        w.type(1, 60)
        expect(w.weights()).toEqual([60, 60, 60])
        expect(Object.keys(w.entries())).toEqual(["0-0"])
    })

    it("keeps a weight the member typed on a later set", () => {
        const w = workout(blockOf(60, 60, 60))
        w.type(1, 80)
        w.complete(1)
        w.type(3, 65)
        w.cancel(1)
        w.type(1, 70)
        w.complete(1)
        expect(w.weights()).toEqual([70, 70, 65])
    })

    it("keeps a weight the member typed even when it is the target", () => {
        const w = workout(blockOf(60, 60, 60))
        w.type(1, 80)
        w.complete(1)
        w.type(2, 60)
        w.repeat()
        expect(w.weights()).toEqual([80, 60, 80])
        // Set 2 was really done with 60, so set 3 follows that.
        w.complete(2)
        expect(w.weights()).toEqual([80, 60, 60])
    })

    it("never changes a set that is done, and the rest follows the nearest one", () => {
        const w = workout(blockOf(60, 60, 60, 60))
        w.type(1, 80)
        w.complete(1)
        w.complete(2)
        w.type(1, 70)
        expect(w.weights()).toEqual([70, 80, 80, 80])
        w.cancel(2)
        expect(w.weights()).toEqual([70, 70, 70, 70])
    })

    it("copies only to sets with the same target", () => {
        const w = workout(blockOf(20, 60, 60, 80, null))
        w.type(2, 62.5)
        w.complete(2)
        expect(w.weights()).toEqual([20, 62.5, 62.5, 80, null])
    })

    it("gives an open weight to the other open sets", () => {
        const w = workout(blockOf(null, null))
        w.type(1, 40)
        w.complete(1)
        expect(w.weights()).toEqual([40, 40])
    })

    it("keeps reps the member changed on a copied set, and the weight still follows", () => {
        const w = workout(blockOf(60, 60))
        w.type(1, 80)
        w.complete(1)
        w.change(2, { reps: 5 })
        w.type(1, 70)
        expect(w.set(2)).toEqual({ weightKg: 70, reps: 5, carried: true })
        w.cancel(1)
        expect(w.set(2)).toEqual({ weightKg: 60, reps: 5 })
    })

    it("still knows after a reload which weights were copied", () => {
        const w = workout(blockOf(60, 60, 60))
        w.type(1, 80)
        w.complete(1)
        w.type(3, 65)
        w.reload()
        w.cancel(1)
        w.type(1, 70)
        w.complete(1)
        expect(w.weights()).toEqual([70, 70, 65])
    })

    it("changes nothing when repeated, and never reaches the server", () => {
        const w = workout(blockOf(60, 60))
        w.type(1, 80)
        w.complete(1)
        w.complete(2)
        const before = w.entries()
        w.repeat()
        expect(w.entries()).toEqual(before)
        expect(w.payload().map((set) => set.weightKg)).toEqual([80, 80])
        expect(JSON.stringify(w.payload())).not.toContain("carried")
    })
})

describe("numbers from the keypad", () => {
    it("takes digits, one decimal point and a comma, and ignores the rest", () => {
        expect(acceptDigits("62,5", 2)).toBe("62.5")
        expect(acceptDigits("062.5", 2)).toBe("62.5")
        expect(acceptDigits("0.", 2)).toBe("0.")
        expect(acceptDigits("62.555", 2)).toBeNull()
        expect(acceptDigits("-5", 2)).toBeNull()
        expect(acceptDigits("1.5", 0)).toBeNull()
        expect(acceptDigits("", 0)).toBe("")
    })

    it("reads a weight in the unit on screen", () => {
        expect(readWeight("62.5", "kg")).toEqual({ ok: true, value: 62.5 })
        expect(readWeight("135", "lbs")).toEqual({ ok: true, value: 61.23 })
        for (const nothing of ["", "0"]) expect(readWeight(nothing, "kg")).toEqual({ ok: true, value: null })
        expect(readWeight("500", "kg")).toEqual({ ok: true, value: 500 })
        expect(readWeight("500.5", "kg")).toMatchObject({ ok: false, error: expect.stringContaining("500kg") })
        expect(readWeight("1103", "lbs")).toMatchObject({ ok: false, error: expect.stringContaining("1102lb") })
        expect(readWeight(".", "kg")).toMatchObject({ ok: false })
    })

    it("reads reps the server accepts", () => {
        expect(readReps("12")).toEqual({ ok: true, value: 12 })
        for (const wrong of ["", "0", "51"]) expect(readReps(wrong)).toMatchObject({ ok: false })
    })
})
