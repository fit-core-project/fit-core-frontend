"use client"

import { ChevronDown } from "lucide-react"
import AnatomyModel from "@/app/components/AnatomyModel"
import { Button, Section, Surface, TextAreaField, ToggleChip } from "@/components/ui"
import { equipmentLabel, goalLabel, muscleLabel, readinessLabel } from "@/utils/displayLabels"
import { WEIGHTED_EQUIPMENT, type RoutineFormState } from "@/utils/requestAssembler"
import { asLevels, GOALS, hasAll, nextSoreness, PRESETS, READINESS, TIME, toggle, togglePreset } from "./routinesModel"

/** Everything the generate request can say. Nothing is filled in from a profile. */
export function SettingsForm({ settings, onChange }: { settings: RoutineFormState; onChange: (patch: Partial<RoutineFormState>) => void }) {
    const { targetMuscles, timeAvailable, goal, equipment, readinessLevel, painAreas, domsData, userNote } = settings
    const conditions = painAreas.length + Object.keys(domsData).length

    return (
        <>
            <Section
                title="운동 부위"
                action={
                    <Button variant="ghost" className="-mr-2" disabled={targetMuscles.length === 0} onClick={() => onChange({ targetMuscles: [] })}>
                        부위 초기화
                    </Button>
                }
            >
                <div role="group" aria-label="분할로 한 번에 고르기" className="grid grid-cols-4 gap-2">
                    {PRESETS.map(({ split, label, line, muscles }) => (
                        <ToggleChip
                            key={split}
                            line={line}
                            className="px-1!"
                            pressed={hasAll(targetMuscles, muscles)}
                            onClick={() => onChange({ targetMuscles: togglePreset(targetMuscles, muscles) })}
                        >
                            {label}
                        </ToggleChip>
                    ))}
                </div>
                <Surface tone="sunken">
                    <AnatomyModel
                        mode="target"
                        data={asLevels(targetMuscles)}
                        onMuscleClick={(muscle) => onChange({ targetMuscles: toggle(targetMuscles, muscle) })}
                    />
                </Surface>
                <p className="text-body-sm text-ink-2">
                    {targetMuscles.length > 0 ? `고른 부위: ${targetMuscles.map(muscleLabel).join(", ")}` : "분할을 고르거나 인체도에서 부위를 누르세요."}
                </p>
            </Section>

            <Section title="운동 시간" action={<span className="text-title font-extrabold tabular-nums text-brand">{timeAvailable}분</span>}>
                <input
                    type="range"
                    aria-label="운동 시간(분)"
                    aria-valuetext={`${timeAvailable}분`}
                    min={TIME.min}
                    max={TIME.max}
                    step={TIME.step}
                    value={timeAvailable}
                    onChange={(event) => onChange({ timeAvailable: Number(event.target.value) })}
                    className="min-h-11 w-full cursor-pointer accent-brand"
                />
            </Section>

            <Section title="훈련 목표">
                <div role="group" aria-label="훈련 목표, 하나만 고르기" className="flex flex-wrap gap-2">
                    {GOALS.map((item) => (
                        <ToggleChip key={item} pressed={goal === item} onClick={() => onChange({ goal: item })}>
                            {goalLabel(item)}
                        </ToggleChip>
                    ))}
                </div>
            </Section>

            <Section title="사용할 장비">
                <div role="group" aria-label="사용할 장비, 여러 개 고르기" className="flex flex-wrap gap-2">
                    {WEIGHTED_EQUIPMENT.map((item) => (
                        <ToggleChip key={item} pressed={equipment.includes(item)} onClick={() => onChange({ equipment: toggle(equipment, item) })}>
                            {equipmentLabel(item)}
                        </ToggleChip>
                    ))}
                </div>
                <p className="text-body-sm text-ink-2">맨몸 운동은 장비 선택과 상관없이 들어갈 수 있어요.</p>
            </Section>

            <Section title="오늘 컨디션">
                <div role="group" aria-label="오늘 컨디션, 하나만 고르기" className="grid grid-cols-3 gap-2">
                    {READINESS.map((item) => (
                        <ToggleChip key={item} pressed={readinessLevel === item} onClick={() => onChange({ readinessLevel: item })}>
                            {readinessLabel(item)}
                        </ToggleChip>
                    ))}
                </div>
                {/* A named group: the body part lists inside turn their own arrows with the plain one. */}
                <details className="group/condition rounded-control border border-hairline bg-ground">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-body-sm font-bold text-ink [&::-webkit-details-marker]:hidden">
                        <span>
                            통증과 근육통 <span className="font-normal text-ink-2">{conditions > 0 ? `${conditions}곳` : "없음"}</span>
                        </span>
                        <ChevronDown className="size-4 shrink-0 text-ink-2 transition-transform duration-150 group-open/condition:rotate-180" aria-hidden />
                    </summary>
                    <div className="grid gap-6 border-t border-hairline p-3 sm:grid-cols-2">
                        <div role="group" aria-label="통증이 있는 부위">
                            <p className="mb-3 text-body-sm font-bold text-ink">통증이 있는 부위</p>
                            <AnatomyModel
                                mode="injury"
                                data={asLevels(painAreas)}
                                onMuscleClick={(muscle) => onChange({ painAreas: toggle(painAreas, muscle) })}
                            />
                        </div>
                        <div role="group" aria-label="근육통이 있는 부위">
                            <p className="mb-3 text-body-sm font-bold text-ink">근육통이 있는 부위</p>
                            <AnatomyModel
                                mode="doms"
                                data={domsData}
                                onMuscleClick={(muscle) => onChange({ domsData: nextSoreness(domsData, muscle) })}
                            />
                        </div>
                    </div>
                </details>
            </Section>

            <TextAreaField
                label="AI 코치에게 남길 말"
                optional
                value={userNote}
                onChange={(event) => onChange({ userNote: event.target.value })}
                placeholder="예: 무릎이 안 좋으니 스쿼트는 빼 주세요."
            />
        </>
    )
}
