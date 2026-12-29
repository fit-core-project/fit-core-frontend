"use client"

import { useState } from "react"
import { Button, Sheet, TextField, ToggleChip } from "@/components/ui"
import { muscleLabel, readinessLabel } from "@/utils/displayLabels"
import { type ConditionAnswers, MAX_DOMS, MAX_SLEEP_HOURS, type Readiness } from "./weightSession"

const READINESS: Readiness[] = ["LOW", "NORMAL", "HIGH"]
const DOMS = Array.from({ length: MAX_DOMS + 1 }, (_, level) => level)

type ConditionSheetProps = {
    /** What the member agreed to use earlier in this workout, or null. */
    condition: ConditionAnswers | null
    /** Muscles of today's routine. */
    muscles: string[]
    onClose: () => void
    /** Null: nothing more is sent and nothing is kept on this device. */
    onSave: (condition: ConditionAnswers | null) => void
}

function readSleep(text: string): { hours?: number; error?: string } {
    if (text.trim() === "") return {}
    const hours = Number(text)
    return Number.isFinite(hours) && hours >= 0 && hours <= MAX_SLEEP_HOURS ? { hours } : { error: `0~${MAX_SLEEP_HOURS}시간으로 적어 주세요.` }
}

/** Asks for health data, so nothing is chosen in advance and nothing is used before the member agrees. Mount it to open it. */
export function ConditionSheet({ condition, muscles, onClose, onSave }: ConditionSheetProps) {
    const [answers, setAnswers] = useState<ConditionAnswers>(condition ?? {})
    const [sleepText, setSleepText] = useState(condition?.sleepHours?.toString() ?? "")
    const sleep = readSleep(sleepText)

    const { readiness, doms, pain } = answers
    const noPain = pain !== undefined && !pain.other && pain.muscles.length === 0
    const answered = readiness !== undefined || doms !== undefined || pain !== undefined || sleep.hours !== undefined

    const setPain = (change: { muscles?: string[]; other?: boolean }) => {
        const next = { muscles: pain?.muscles ?? [], other: pain?.other ?? false, ...change }
        // Taking the last part back is not the same as saying that nothing hurts.
        setAnswers({ ...answers, pain: next.other || next.muscles.length > 0 ? next : undefined })
    }

    const save = () => {
        const given: ConditionAnswers = {
            ...(readiness ? { readiness } : {}),
            ...(sleep.hours !== undefined ? { sleepHours: sleep.hours } : {}),
            ...(doms !== undefined ? { doms } : {}),
            ...(pain ? { pain } : {}),
        }
        onSave(given)
    }

    return (
        <Sheet
            open
            onClose={onClose}
            title="오늘 컨디션 반영하기"
            description="답한 항목만 써요. 모두 선택이에요."
            footer={
                <div className="flex flex-col gap-2">
                    {sleep.error && (
                        <p role="alert" className="text-caption text-danger-ink">
                            수면 시간을 확인해 주세요.
                        </p>
                    )}
                    <Button variant="primary" size="lg" block disabled={!answered || sleep.error !== undefined} onClick={save}>
                        동의하고 반영하기
                    </Button>
                    <Button variant="ghost" size="lg" block onClick={condition ? () => onSave(null) : onClose}>
                        {condition ? "그만 보내고 이 기기에서 지우기" : "반영하지 않기"}
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-5">
                <fieldset>
                    <legend className="mb-2 text-body-sm font-bold text-ink">컨디션</legend>
                    <div className="grid grid-cols-3 gap-2">
                        {READINESS.map((value) => (
                            <ToggleChip
                                key={value}
                                pressed={readiness === value}
                                onClick={() => setAnswers({ ...answers, readiness: readiness === value ? undefined : value })}
                            >
                                {readinessLabel(value)}
                            </ToggleChip>
                        ))}
                    </div>
                </fieldset>

                <TextField
                    label="어젯밤 수면"
                    optional
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={MAX_SLEEP_HOURS}
                    step={0.5}
                    suffix="시간"
                    value={sleepText}
                    error={sleep.error}
                    onChange={(event) => setSleepText(event.target.value)}
                />

                <fieldset>
                    <legend className="mb-2 text-body-sm font-bold text-ink">오늘 쓸 부위의 근육통</legend>
                    <div className="grid grid-cols-6 gap-1.5">
                        {DOMS.map((level) => (
                            <ToggleChip
                                key={level}
                                pressed={doms === level}
                                aria-label={`근육통 ${level}, 0은 없음 ${MAX_DOMS}는 매우 심함`}
                                className="px-0! tabular-nums"
                                onClick={() => setAnswers({ ...answers, doms: doms === level ? undefined : level })}
                            >
                                {level}
                            </ToggleChip>
                        ))}
                    </div>
                    <p className="mt-1 flex justify-between text-caption text-ink-2" aria-hidden>
                        <span>없음</span>
                        <span>매우 심함</span>
                    </p>
                </fieldset>

                <fieldset>
                    <legend className="mb-2 text-body-sm font-bold text-ink">통증</legend>
                    <div className="flex flex-wrap gap-2">
                        <ToggleChip
                            pressed={noPain}
                            onClick={() => setAnswers({ ...answers, pain: noPain ? undefined : { muscles: [], other: false } })}
                        >
                            통증 없음
                        </ToggleChip>
                        {muscles.map((muscle) => {
                            const pressed = pain?.muscles.includes(muscle) ?? false
                            return (
                                <ToggleChip
                                    key={muscle}
                                    pressed={pressed}
                                    onClick={() =>
                                        setPain({ muscles: pressed ? pain!.muscles.filter((item) => item !== muscle) : [...(pain?.muscles ?? []), muscle] })
                                    }
                                >
                                    {muscleLabel(muscle)}
                                </ToggleChip>
                            )
                        })}
                        <ToggleChip pressed={pain?.other ?? false} onClick={() => setPain({ other: !pain?.other })}>
                            다른 부위
                        </ToggleChip>
                    </div>
                    <p className="mt-2 text-caption text-ink-2">
                        고른 부위를 쓰는 운동은 중량을 추천하지 않아요. 다른 부위를 고르면 오늘은 모든 운동의 추천을 멈춰요.
                    </p>
                </fieldset>

                <div className="rounded-control bg-surface p-3 text-caption text-ink-2">
                    <p className="font-bold text-ink">건강 정보 이용 안내</p>
                    <p className="mt-1">
                        동의하면 중량 추천을 위해 컨디션, 수면 시간, 근육통, 통증 여부 중 답한 항목을 Fit Core 서버로 보내요. 세트에 표시한 통증도 추천
                        결과와 함께 보내요. 동의하지 않아도 운동과 중량 추천은 그대로 쓸 수 있어요.
                    </p>
                    <p className="mt-1">
                        보낸 내용은 서버에 저장되어 다음 추천에도 쓰일 수 있어요. 그만 보내도 이미 보낸 내용은 서버에서 지워지지 않아요. 이 기기에 둔
                        답변은 운동을 저장하거나 버리면 지워져요.
                    </p>
                </div>
            </div>
        </Sheet>
    )
}
