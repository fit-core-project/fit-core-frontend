"use client"

import { Minus, Plus } from "lucide-react"
import type { ActualSet } from "@/utils/activeWorkout"
import { MAX_REPS, MAX_WEIGHT_KG, MIN_REPS, stepReps, stepWeight, toDisplayWeight, unitLabel, WEIGHT_STEP, type WeightUnit } from "@/utils/workoutSets"
import { ToggleChip } from "@/components/ui"
import type { RouteLine } from "@/utils/routeLine"

type StepperProps = {
    label: string
    value: string
    unit?: string
    decLabel: string
    incLabel: string
    onDec: () => void
    onInc: () => void
    decDisabled?: boolean
    incDisabled?: boolean
}

const STEP_BUTTON =
    "inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-ground text-brand transition-colors duration-150 hover:bg-tint active:bg-hairline sm:size-16 disabled:opacity-40 disabled:hover:bg-ground"

function Stepper({ label, value, unit, decLabel, incLabel, onDec, onInc, decDisabled, incDisabled }: StepperProps) {
    return (
        <div role="group" aria-label={label} className="flex items-center gap-1.5 rounded-panel bg-surface p-3 short:py-1 sm:p-5">
            <button type="button" className={STEP_BUTTON} onClick={onDec} disabled={decDisabled} aria-label={decLabel}>
                <Minus className="size-6" aria-hidden />
            </button>
            <p className="flex min-w-0 flex-1 items-baseline justify-center gap-1 tabular-nums text-ink" aria-live="off">
                <span className={value.length > 4 ? "text-[clamp(1.65rem,8vw,3.5rem)] leading-none font-extrabold tracking-tight" : "text-[clamp(2.25rem,12vw,4rem)] leading-none font-extrabold tracking-tight"}>{value}</span>
                {unit && <span className="text-body font-semibold text-ink-2 sm:text-title-sm">{unit}</span>}
            </p>
            <button type="button" className={STEP_BUTTON} onClick={onInc} disabled={incDisabled} aria-label={incLabel}>
                <Plus className="size-6" aria-hidden />
            </button>
        </div>
    )
}

type SetLoggerProps = {
    bodyweight: boolean
    actual: ActualSet
    unit: WeightUnit
    line: RouteLine
    onChange: (next: ActualSet) => void
}

/** Weight and reps for the set about to be marked done. Defaults to the prescription; values are kept in kg. */
export function SetLogger({ bodyweight, actual, unit, line, onChange }: SetLoggerProps) {
    const step = WEIGHT_STEP[unit]
    const u = unitLabel(unit)
    const unweighted = actual.weightKg == null || !Number.isFinite(actual.weightKg) || actual.weightKg <= 0
    const weightValue = unweighted ? (bodyweight ? "맨몸" : "미지정") : `${toDisplayWeight(actual.weightKg as number, unit)}`

    return (
        <div className="flex flex-col gap-3 short:gap-2">
            <Stepper
                label="무게"
                value={weightValue}
                unit={unweighted ? undefined : u}
                decLabel={`무게 ${step}${u} 줄이기`}
                incLabel={`무게 ${step}${u} 늘리기`}
                onDec={() => onChange({ ...actual, weightKg: stepWeight(actual.weightKg, unit, -1) })}
                onInc={() => onChange({ ...actual, weightKg: stepWeight(actual.weightKg, unit, 1) })}
                decDisabled={unweighted}
                incDisabled={!unweighted && (actual.weightKg as number) >= MAX_WEIGHT_KG}
            />
            <Stepper
                label="횟수"
                value={`${actual.reps}`}
                unit="회"
                decLabel="횟수 1회 줄이기"
                incLabel="횟수 1회 늘리기"
                onDec={() => onChange({ ...actual, reps: stepReps(actual.reps, -1) })}
                onInc={() => onChange({ ...actual, reps: stepReps(actual.reps, 1) })}
                decDisabled={actual.reps <= MIN_REPS}
                incDisabled={actual.reps >= MAX_REPS}
            />
            <div className="flex justify-center">
                <ToggleChip
                    pressed={actual.isFailure === true}
                    line={line}
                    onClick={() => onChange({ ...actual, isFailure: !actual.isFailure })}
                >
                    한계까지 반복했어요
                </ToggleChip>
            </div>
        </div>
    )
}
