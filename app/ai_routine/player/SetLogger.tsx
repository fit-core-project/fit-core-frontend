"use client"

import { type CSSProperties, useState } from "react"
import { Minus, Plus } from "lucide-react"
import { type ActualSet, MAX_RIR } from "@/utils/activeWorkout"
import { formatWeight, MAX_REPS, MAX_WEIGHT_KG, MIN_REPS, stepReps, stepWeight, toDisplayWeight, unitLabel, WEIGHT_STEP, type WeightUnit } from "@/utils/workoutSets"
import { readReps, readWeight, WEIGHT_DECIMALS } from "@/utils/numberEntry"
import { withWeight } from "@/utils/weightCarry"
import { ToggleChip } from "@/components/ui"
import type { RouteLine } from "@/utils/routeLine"
import { NumberPad } from "./NumberPad"

type StepperProps = {
    label: string
    value: string
    unit?: string
    decLabel: string
    incLabel: string
    onDec: () => void
    onInc: () => void
    onType: () => void
    decDisabled?: boolean
    incDisabled?: boolean
}

const STEP_BUTTON =
    "inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-ground text-brand transition-colors duration-150 hover:bg-tint active:bg-hairline sm:size-16 disabled:opacity-40 disabled:hover:bg-ground"

/** − and + for small changes. The number itself opens the keypad. */
function Stepper({ label, value, unit, decLabel, incLabel, onDec, onInc, onType, decDisabled, incDisabled }: StepperProps) {
    return (
        <div role="group" aria-label={label} className="flex items-center gap-1.5 rounded-panel bg-surface p-3 short:py-1 sm:p-5">
            <button type="button" className={STEP_BUTTON} onClick={onDec} disabled={decDisabled} aria-label={decLabel}>
                <Minus className="size-6" aria-hidden />
            </button>
            <button
                type="button"
                onClick={onType}
                aria-label={`${label} ${value}${unit ?? ""} 직접 입력`}
                className="flex min-h-14 min-w-0 flex-1 items-center justify-center rounded-control transition-colors duration-150 hover:bg-ground active:bg-hairline"
            >
                <span className="flex min-w-0 items-baseline justify-center gap-1 border-b-2 border-dashed border-ink-3 pb-1 tabular-nums text-ink">
                    <span className={value.length > 4 ? "text-[clamp(1.65rem,8vw,3.5rem)] leading-none font-extrabold tracking-tight" : "text-[clamp(2.25rem,12vw,4rem)] leading-none font-extrabold tracking-tight"}>{value}</span>
                    {unit && <span className="text-body font-semibold text-ink-2 sm:text-title-sm">{unit}</span>}
                </span>
            </button>
            <button type="button" className={STEP_BUTTON} onClick={onInc} disabled={incDisabled} aria-label={incLabel}>
                <Plus className="size-6" aria-hidden />
            </button>
        </div>
    )
}

const RIR_CHOICES = Array.from({ length: MAX_RIR + 1 }, (_, rir) => rir)

/** Values the keypad offers with one tap. */
export interface SetPreset {
    label: string
    weightKg: number | null
    reps: number
}

type SetLoggerProps = {
    bodyweight: boolean
    actual: ActualSet
    unit: WeightUnit
    line: RouteLine
    presets?: SetPreset[]
    onChange: (next: ActualSet) => void
}

/** Weight and reps for one set. Defaults to the prescription; values are kept in kg. */
export function SetLogger({ bodyweight, actual, unit, line, presets = [], onChange }: SetLoggerProps) {
    const [typing, setTyping] = useState<"weight" | "reps" | null>(null)
    const step = WEIGHT_STEP[unit]
    const u = unitLabel(unit)
    const unweighted = actual.weightKg == null || !Number.isFinite(actual.weightKg) || actual.weightKg <= 0
    const weightText = unweighted ? "" : `${toDisplayWeight(actual.weightKg as number, unit)}`
    const weightValue = unweighted ? (bodyweight ? "맨몸" : "미지정") : weightText

    const applyWeight = (text: string) => {
        // The same text keeps the exact kg. Reading 137.8lb back would turn 62.5kg into 62.51kg.
        const entry = text === weightText ? ({ ok: true, value: actual.weightKg } as const) : readWeight(text, unit)
        if (!entry.ok) return entry.error
        onChange(withWeight(actual, entry.value))
        return null
    }
    const applyReps = (text: string) => {
        const entry = readReps(text)
        if (!entry.ok) return entry.error
        onChange({ ...actual, reps: entry.value })
        return null
    }

    return (
        <div className="flex flex-col gap-3 short:gap-2">
            <Stepper
                label="무게"
                value={weightValue}
                unit={unweighted ? undefined : u}
                decLabel={`무게 ${step}${u} 줄이기`}
                incLabel={`무게 ${step}${u} 늘리기`}
                onDec={() => onChange(withWeight(actual, stepWeight(actual.weightKg, unit, -1)))}
                onInc={() => onChange(withWeight(actual, stepWeight(actual.weightKg, unit, 1)))}
                onType={() => setTyping("weight")}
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
                onType={() => setTyping("reps")}
                decDisabled={actual.reps <= MIN_REPS}
                incDisabled={actual.reps >= MAX_REPS}
            />
            <div role="group" aria-label="더 할 수 있었던 횟수, 선택" className="flex flex-col gap-1.5">
                <p className="text-body-sm text-ink-2" aria-hidden>
                    몇 번 더 할 수 있었나요? (선택)
                </p>
                <div className="grid grid-cols-[1.6fr_repeat(5,1fr)] gap-1.5">
                    <ToggleChip
                        pressed={actual.rir === undefined}
                        line={line}
                        className="px-0! text-caption!"
                        onClick={() => onChange({ ...actual, rir: undefined })}
                    >
                        입력 안 함
                    </ToggleChip>
                    {RIR_CHOICES.map((rir) => (
                        <ToggleChip
                            key={rir}
                            pressed={actual.rir === rir}
                            line={line}
                            aria-label={`여유 ${rir}회${rir === MAX_RIR ? " 이상" : ""}`}
                            className="px-0! tabular-nums"
                            onClick={() => onChange({ ...actual, rir })}
                        >
                            {rir === MAX_RIR ? `${rir}+` : rir}
                        </ToggleChip>
                    ))}
                </div>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5">
                <ToggleChip
                    pressed={actual.isFailure === true}
                    line={line}
                    onClick={() => onChange({ ...actual, isFailure: !actual.isFailure })}
                >
                    한계까지 반복했어요
                </ToggleChip>
                {/* Only used for the next suggested load, which a bodyweight set does not get. */}
                {!bodyweight && (
                    <ToggleChip
                        pressed={actual.formIssue === true}
                        line={line}
                        onClick={() => onChange({ ...actual, formIssue: !actual.formIssue })}
                    >
                        자세가 흐트러졌어요
                    </ToggleChip>
                )}
                <ToggleChip
                    pressed={actual.pain === true}
                    style={{ "--chip": "var(--color-danger)" } as CSSProperties}
                    onClick={() => onChange({ ...actual, pain: !actual.pain })}
                >
                    통증이 있어요
                </ToggleChip>
            </div>
            {typing === "weight" && (
                <NumberPad
                    title="무게 입력"
                    unit={u}
                    initial={weightText}
                    decimals={WEIGHT_DECIMALS[unit]}
                    hint={bodyweight ? "비워 두면 맨몸으로 기록해요." : "비워 두면 무게 없이 기록해요."}
                    presets={presets.flatMap((preset) =>
                        preset.weightKg
                            ? [{ label: `${preset.label} ${formatWeight(preset.weightKg, unit)}`, text: `${toDisplayWeight(preset.weightKg, unit)}` }]
                            : [],
                    )}
                    line={line}
                    onApply={applyWeight}
                    onClose={() => setTyping(null)}
                />
            )}
            {typing === "reps" && (
                <NumberPad
                    title="횟수 입력"
                    unit="회"
                    initial={`${actual.reps}`}
                    decimals={0}
                    presets={presets.map((preset) => ({ label: `${preset.label} ${preset.reps}회`, text: `${preset.reps}` }))}
                    line={line}
                    onApply={applyReps}
                    onClose={() => setTyping(null)}
                />
            )}
        </div>
    )
}
