import { kgToDisplay } from "@/app/routine/draft/draftEditing"
import { Button, Notice, Tag } from "@/components/ui"
import type { RoutineBlock, WeightConfidence, WeightRecommendation } from "@/types/routine"
import { withLoadUnit } from "@/utils/loadUnit"
import { CONFIDENCE_LABEL } from "@/utils/weightRecommendation"
import type { WeightUnit } from "@/utils/workoutSets"
import { WeightDetails } from "./WeightDetails"
import { generatedToday, isSameLoad, takesSuggestion } from "./weightSession"

const LEAST_SURE: WeightConfidence[] = ["LOW", "MEDIUM", "HIGH"]

/** The suggestions that came with the routine, for the working sets of this exercise, by their place in the list. */
export function draftRecommendations(block: RoutineBlock): Map<number, WeightRecommendation> {
    const found = new Map<number, WeightRecommendation>()
    block.prescription.forEach((_, index) => {
        const recommendation = takesSuggestion(block, index) ? generatedToday(block, index) : null
        if (recommendation) found.set(index, recommendation)
    })
    return found
}

/** The block with the suggested loads. Sets without one, and every other value, stay as they are. */
export function withSuggestedLoads(block: RoutineBlock): RoutineBlock {
    const found = draftRecommendations(block)
    if ([...found.values()].some((item) => item.blocked)) return block
    return { ...block, prescription: block.prescription.map((set, index) => ({ ...set, targetWeightKg: found.get(index)?.weightKg ?? set.targetWeightKg })) }
}

type DraftWeightNoteProps = {
    block: RoutineBlock
    unit: WeightUnit
    /** The exercise is open for editing. */
    expanded: boolean
    onApply: () => void
}

/** What the server suggests for this exercise next to what the routine has. Nothing is applied until the member asks. */
export function DraftWeightNote({ block, unit, expanded, onApply }: DraftWeightNoteProps) {
    const found = [...draftRecommendations(block).entries()]
    if (found.length === 0) return null
    const all = found.map(([, recommendation]) => recommendation)

    const blocked = all.find((item) => item.blocked)
    if (blocked) {
        return (
            <Notice tone="danger" title="중량을 추천하지 않는 운동이에요">
                {blocked.reasons.map((reason, index) => (
                    <p key={index}>{reason}</p>
                ))}
            </Notice>
        )
    }

    const loads = found.flatMap(([index, { weightKg, unit: counts = "KG" }]) => (weightKg === null ? [] : [{ index, weightKg, counts }]))
    if (loads.length === 0) {
        return <p className="text-body-sm text-ink-2">추천할 중량이 없어요. {all[0].reasons[0] ?? "운동을 시작하면 세트마다 다시 확인해요."}</p>
    }

    // Numbers that count different things have no range between them.
    const ranges = [...new Set(loads.map(({ counts }) => counts))].map((counts) => {
        const shown = loads.filter((load) => load.counts === counts).map(({ weightKg }) => kgToDisplay(weightKg, unit))
        const [low, high] = [Math.min(...shown), Math.max(...shown)]
        return withLoadUnit(`${low === high ? low : `${low}–${high}`}${unit}`, counts)
    })
    const applied = loads.every(({ index, weightKg }) => isSameLoad(block.prescription[index].targetWeightKg, weightKg))
    const confidence = LEAST_SURE.find((level) => all.some((item) => item.confidence === level))!

    return (
        <div className="flex flex-col gap-2 rounded-control border border-hairline bg-ground px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="text-body-sm text-ink-2 tabular-nums">
                    추천 중량{" "}
                    <span className="text-body font-bold text-ink">{ranges.join(" · ")}</span>
                </p>
                <p className="flex gap-1">
                    {all.some((item) => item.exploration) && <Tag>탐색</Tag>}
                    <Tag>{CONFIDENCE_LABEL[confidence]}</Tag>
                </p>
            </div>
            {expanded && <WeightDetails recommendation={all[0]} unit={unit} />}
            {applied ? (
                <p className="text-caption text-ink-2">세트에 적용돼 있어요.</p>
            ) : (
                <Button onClick={onApply}>추천 중량 적용</Button>
            )}
        </div>
    )
}
