import { RoutineBlock, SetPrescription } from "@/types/routine"

const FIELDS: { label: string; unit: string; read: (set: SetPrescription) => number | string }[] = [
    { label: "무게", unit: "kg", read: (set) => set.targetWeightKg ?? "미지정" },
    { label: "횟수", unit: "회", read: (set) => set.targetReps },
    { label: "휴식", unit: "초", read: (set) => set.targetRestSec },
]

/** "70/72.5kg". The unit follows the last value, unless that one is a word. */
function valuesOf(block: RoutineBlock, { unit, read }: (typeof FIELDS)[number]): string {
    const values = block.prescription.map(read)
    return values.join("/") + (typeof values[values.length - 1] === "number" ? unit : "")
}

/**
 * What the member changed before saving, one line per exercise and kind of change. Empty means the routine was accepted
 * as it was. Blocks are matched by `clientBlockId`: their place in the list changes when one is moved, added or removed.
 */
export function generateEditSummary(initialBlocks: RoutineBlock[], currentBlocks: RoutineBlock[]): string[] {
    const summary: string[] = []
    const initialById = new Map(initialBlocks.map((block) => [block.clientBlockId, block]))
    const currentIds = new Set(currentBlocks.map((block) => block.clientBlockId))

    for (const block of initialBlocks) {
        if (!currentIds.has(block.clientBlockId)) summary.push(`${block.exerciseName} 제거`)
    }

    for (const block of currentBlocks) {
        const before = initialById.get(block.clientBlockId)
        if (!before) {
            summary.push(`${block.exerciseName} 추가`)
            continue
        }
        if (before.exerciseId !== block.exerciseId) summary.push(`${before.exerciseName} → ${block.exerciseName} 교체`)
        const [from, to] = [before.prescription.length, block.prescription.length]
        if (from !== to) summary.push(`${block.exerciseName}: ${from}세트 → ${to}세트로 변경`)
        // A replaced exercise starts with its own values, so only its set count is comparable.
        if (before.exerciseId !== block.exerciseId) continue
        for (const field of FIELDS) {
            const shared = Math.min(from, to)
            const changed = block.prescription.slice(0, shared).some((set, i) => field.read(set) !== field.read(before.prescription[i]))
            if (changed) summary.push(`${block.exerciseName} ${field.label}: ${valuesOf(before, field)} → ${valuesOf(block, field)}`)
        }
    }

    const kept = initialBlocks.map((block) => block.clientBlockId).filter((id) => currentIds.has(id))
    const order = currentBlocks.map((block) => block.clientBlockId).filter((id) => initialById.has(id))
    if (kept.some((id, i) => id !== order[i])) summary.push("운동 순서 변경")

    return summary
}
