import type { RoutineBlock } from "@/types/routine"
import type { ActualSet } from "@/utils/activeWorkout"
import { actualFor, prescribedWeight, setKey, targetActual } from "@/utils/workoutSets"

/*
 * A weight lifted on one set is copied to the later sets that had the same target, so the member does not type it again.
 * A copy is marked `carried`. It follows its source until that set is done or the member types a weight there, so a
 * correction (80 → cancel → 70) reaches every set that only repeated the mistake.
 */

const sameWeight = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005)

/** The member chose this weight for this set. It is theirs from now on and no longer follows an earlier set. */
export function withWeight(actual: ActualSet, weightKg: number | null): ActualSet {
    const next = { ...actual, weightKg }
    delete next.carried
    return next
}

/** Nothing on this set differs from the plan, so it needs no entry of its own. */
function isPlanned(actual: ActualSet, planned: ActualSet): boolean {
    return (
        actual.weightKg === planned.weightKg &&
        actual.reps === planned.reps &&
        !actual.isFailure &&
        actual.rir === undefined &&
        !actual.formIssue &&
        !actual.pain
    )
}

/**
 * Works out every copied weight of one exercise again from the sets that are done. Call it after a set was completed,
 * cancelled or corrected. Done sets and typed weights never change here. Repeating it changes nothing.
 */
export function recarryWeights(
    block: RoutineBlock,
    blockIndex: number,
    checkedSets: ReadonlySet<string>,
    actuals: Record<string, ActualSet>,
): Record<string, ActualSet> {
    const next = { ...actuals }
    const targetOf = (index: number) => prescribedWeight(block.prescription[index]?.targetWeightKg)
    block.prescription.forEach((_, index) => {
        const key = setKey(blockIndex, index)
        const own = next[key]
        // A set without an entry was never touched. One with a typed weight belongs to the member.
        if (checkedSets.has(key) || (own && !own.carried)) return

        let source = index - 1
        while (source >= 0 && !(checkedSets.has(setKey(blockIndex, source)) && sameWeight(targetOf(source), targetOf(index)))) source--
        const lifted = source < 0 ? null : actualFor(next, block, blockIndex, source)
        const planned = targetActual(block, index)

        if (lifted && !sameWeight(lifted.weightKg, planned.weightKg)) {
            next[key] = { ...(own ?? planned), weightKg: lifted.weightKg, carried: true }
        } else if (own) {
            const back = withWeight(own, planned.weightKg)
            if (isPlanned(back, planned)) delete next[key]
            else next[key] = back
        }
    })
    return next
}
