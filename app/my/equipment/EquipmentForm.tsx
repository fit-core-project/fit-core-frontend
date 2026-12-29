"use client"

import { useEffect, useRef, useState } from "react"
import { Check, ChevronRight, Plus, X } from "lucide-react"
import type { AccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Notice, Sheet, Skeleton, TextField, ToggleChip } from "@/components/ui"
import { useSettingsStore } from "@/store/settingsStore"
import type { LoadUnit } from "@/types/routine"
import { equipmentLabel, muscleLabel } from "@/utils/displayLabels"
import { LOAD_UNIT_LABEL, LOAD_UNITS } from "@/utils/loadUnit"
import {
    EMPTY_INPUT,
    type EquipmentFields,
    type Exercise,
    formatWeight,
    inUnit,
    knownWeight,
    MAX_WEIGHTS,
    mergeWeights,
    NAME_MAX_LENGTH,
    searchExercises,
    typedWeight,
    weightRange,
    type WeightUnit,
} from "./equipmentModel"

const UNITS = ["kg", "lbs"] as const
const EMPTY_RANGE = { from: "", to: "", gap: "" }
const LOAD_UNIT_HINT: Record<LoadUnit, string> = {
    KG: "바벨이나 머신처럼 드는 중량을 그대로 적어요.",
    ASSIST_KG: "보조 풀업 머신처럼 몸을 받쳐 주는 중량이에요. 숫자가 클수록 쉬워요.",
    PER_HAND_KG: "덤벨처럼 한 손에 드는 중량이에요. 양손을 더하지 말고 적어 주세요.",
}

interface Props {
    title: string
    description?: string
    /** Start values. Without them everything is empty: no weight is suggested. */
    initial?: EquipmentFields
    /** A new row also decides whether it is used for its exercise. An existing one changes that in the list. */
    isNew: boolean
    exercises: AccountResource<Exercise[]>
    exerciseName: (exerciseId: string) => string
    gymNames: string[]
    /** Whether another piece of equipment is in use for the exercise. */
    hasSelected: (exerciseId: string) => boolean
    saving: boolean
    error: string | null
    onSave: (fields: EquipmentFields, selected: boolean) => void
    onClose: () => void
}

export function EquipmentForm({ title, description, initial, isNew, exercises, exerciseName, gymNames, hasSelected, saving, error, onSave, onClose }: Props) {
    const weightUnit = useSettingsStore((state) => state.weightUnit)
    const [unit, setUnit] = useState<WeightUnit>(weightUnit)
    const [gymName, setGymName] = useState(initial?.gymName ?? "")
    const [alias, setAlias] = useState(initial?.alias ?? "")
    const [exerciseId, setExerciseId] = useState(initial?.exerciseId ?? "")
    const [loadUnit, setLoadUnit] = useState<LoadUnit>(initial?.unit ?? "KG")
    const [weightsKg, setWeightsKg] = useState<number[]>(initial?.weightsKg ?? [])
    const [step, setStep] = useState(() => (initial ? knownWeight(initial.unitKg, weightUnit) : EMPTY_INPUT))
    const [range, setRange] = useState(EMPTY_RANGE)
    const [single, setSingle] = useState("")
    const [weightError, setWeightError] = useState<string | null>(null)
    /** Null until the member decides. Then the first equipment of an exercise is the one in use. */
    const [chosenSelected, setChosenSelected] = useState<boolean | null>(null)
    const [touched, setTouched] = useState(false)
    const [attempted, setAttempted] = useState(false)
    const [picking, setPicking] = useState(false)
    const [leaving, setLeaving] = useState(false)
    const exerciseButton = useRef<HTMLButtonElement>(null)
    const returnFocus = useRef(false)

    // The picker takes the place of the form, so the focus has to be brought back by hand.
    useEffect(() => {
        if (picking || !returnFocus.current) return
        returnFocus.current = false
        exerciseButton.current?.focus()
    }, [picking])

    const edit = <T,>(set: (value: T) => void) => (value: T) => {
        setTouched(true)
        setLeaving(false)
        set(value)
    }

    const selected = chosenSelected ?? (exerciseId !== "" && !hasSelected(exerciseId))
    const leftOver = [single, range.from, range.to].some((text) => text.trim() !== "")
    const problems = {
        gymName: gymName.trim() === "" ? "헬스장 이름을 적어 주세요." : undefined,
        exerciseId: exerciseId === "" ? "이 장비로 하는 운동을 골라 주세요." : undefined,
        alias: alias.trim() === "" ? "장비를 알아볼 수 있는 별명을 적어 주세요." : undefined,
        weights: leftOver ? "적어 둔 중량이 아직 목록에 없어요. 목록에 넣거나 지워 주세요." : undefined,
        step: step.kg === null ? "증량 단위를 0보다 크게 적어 주세요." : undefined,
    }
    const names = { gymName: "헬스장 이름", exerciseId: "운동", alias: "장비 별명", weights: "중량 목록", step: "증량 단위" }
    const missing = (Object.keys(names) as (keyof typeof names)[]).filter((key) => problems[key] !== undefined).map((key) => names[key])
    const shown = (key: keyof typeof names) => (attempted ? problems[key] : undefined)

    const changeUnit = (next: WeightUnit) => {
        setUnit(next)
        setWeightError(null)
        setStep((input) => inUnit(input, next))
    }

    const addWeights = (added: number[]): boolean => {
        const next = mergeWeights(weightsKg, added)
        if (next.length > MAX_WEIGHTS) {
            setWeightError(`한 장비에 중량은 ${MAX_WEIGHTS}개까지 넣을 수 있어요.`)
            return false
        }
        setWeightError(null)
        edit(setWeightsKg)(next)
        return true
    }

    const addRange = () => {
        const made = weightRange(range.from, range.to, range.gap, unit)
        if (!made.ok) return setWeightError(made.message)
        if (!addWeights(made.weightsKg)) return
        // The member has just said how far apart the weights are. They can still change it below.
        if (step.text.trim() === "") setStep(typedWeight(range.gap, unit))
        setRange(EMPTY_RANGE)
    }

    const addSingle = () => {
        const { kg } = typedWeight(single, unit)
        if (kg === null) return setWeightError("중량은 0kg 초과 500kg 이하로 입력해 주세요.")
        if (addWeights([kg])) setSingle("")
    }

    const save = () => {
        setAttempted(true)
        if (missing.length > 0 || step.kg === null) return
        onSave({ gymName: gymName.trim(), alias: alias.trim(), exerciseId, ...(loadUnit !== "KG" || initial?.unit ? { unit: loadUnit } : {}), unitKg: step.kg, weightsKg }, selected)
    }

    const close = () => {
        if (saving) return
        if (touched && !leaving) setLeaving(true)
        else onClose()
    }

    const closePicker = () => {
        returnFocus.current = true
        setPicking(false)
    }

    if (picking) {
        return (
            <Sheet
                open
                onClose={closePicker}
                title="운동 고르기"
                description="이 장비로 하는 운동을 골라 주세요."
                footer={
                    <Button variant="secondary" size="lg" block onClick={closePicker}>
                        돌아가기
                    </Button>
                }
            >
                <ExercisePicker
                    exercises={exercises}
                    selectedId={exerciseId}
                    onPick={(id) => {
                        edit(setExerciseId)(id)
                        closePicker()
                    }}
                />
            </Sheet>
        )
    }

    const footer = leaving ? (
        <div className="flex flex-col gap-2">
            <p role="alert" className="text-body-sm text-ink">
                저장하지 않고 닫으면 적은 내용이 사라져요.
            </p>
            <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" size="lg" onClick={() => setLeaving(false)}>
                    계속 작성
                </Button>
                <Button variant="danger" size="lg" onClick={onClose}>
                    저장하지 않고 닫기
                </Button>
            </div>
        </div>
    ) : (
        <div className="flex flex-col gap-2">
            {attempted && missing.length > 0 && (
                <p role="alert" className="text-body-sm text-danger-ink">
                    아직 저장하지 않았어요. 확인할 항목: {missing.join(", ")}
                </p>
            )}
            <Button variant="primary" size="lg" block loading={saving} onClick={save}>
                {saving ? "저장하는 중" : isNew ? "장비 등록하기" : "수정 내용 저장"}
            </Button>
        </div>
    )

    return (
        <Sheet open onClose={close} title={title} description={description} footer={footer}>
            <div className="flex flex-col gap-6">
                {error && <Notice tone="danger">{error}</Notice>}

                <div className="flex flex-col gap-2">
                    <TextField
                        label="헬스장 이름"
                        value={gymName}
                        onChange={(event) => edit(setGymName)(event.target.value)}
                        maxLength={NAME_MAX_LENGTH}
                        autoComplete="off"
                        placeholder="예: 회사 앞 헬스장"
                        error={shown("gymName")}
                    />
                    {gymNames.length > 0 && (
                        <div role="group" aria-label="등록한 헬스장에서 고르기" className="flex flex-wrap gap-2">
                            {gymNames.map((name) => (
                                <ToggleChip key={name} pressed={gymName.trim() === name} onClick={() => edit(setGymName)(name)} className="max-w-full">
                                    <span className="truncate">{name}</span>
                                </ToggleChip>
                            ))}
                        </div>
                    )}
                </div>

                <div className="flex flex-col gap-2">
                    <p id="equipment-exercise" className="text-body-sm font-bold text-ink">
                        운동
                    </p>
                    <button
                        ref={exerciseButton}
                        type="button"
                        aria-labelledby="equipment-exercise equipment-exercise-value"
                        aria-describedby={shown("exerciseId") ? "equipment-exercise-error" : undefined}
                        onClick={() => setPicking(true)}
                        className={`flex min-h-13 w-full items-center justify-between gap-3 rounded-control border bg-ground px-4 text-left text-body hover:border-ink-3 ${
                            shown("exerciseId") ? "border-danger" : "border-rail"
                        }`}
                    >
                        <span id="equipment-exercise-value" className={`min-w-0 truncate ${exerciseId ? "text-ink" : "text-ink-2"}`}>
                            {exerciseId ? exerciseName(exerciseId) : "운동 고르기"}
                        </span>
                        <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
                    </button>
                    {shown("exerciseId") && (
                        <p id="equipment-exercise-error" className="text-caption text-danger-ink">
                            {shown("exerciseId")}
                        </p>
                    )}
                    {!isNew && initial && exerciseId !== initial.exerciseId && (
                        <p role="status" className="text-caption text-ink-2">
                            운동을 바꾸면 &lsquo;사용 중&rsquo;은 따라가지 않아요. 저장한 뒤 목록에서 골라 주세요.
                        </p>
                    )}
                </div>

                <TextField
                    label="장비 별명"
                    value={alias}
                    onChange={(event) => edit(setAlias)(event.target.value)}
                    maxLength={NAME_MAX_LENGTH}
                    autoComplete="off"
                    placeholder="예: 창가 쪽 체스트 프레스"
                    hint="같은 운동 장비가 여러 대일 때 구분할 수 있게 적어 주세요."
                    error={shown("alias")}
                />

                <div className="flex flex-col gap-2">
                    <p id="equipment-load-unit" className="text-body-sm font-bold text-ink">
                        중량 기준
                    </p>
                    <div role="group" aria-labelledby="equipment-load-unit" className="flex flex-wrap gap-2">
                        {LOAD_UNITS.map((option) => (
                            <ToggleChip key={option} pressed={loadUnit === option} onClick={() => edit(setLoadUnit)(option)}>
                                {LOAD_UNIT_LABEL[option]}
                            </ToggleChip>
                        ))}
                    </div>
                    <p className="text-caption text-ink-2">{LOAD_UNIT_HINT[loadUnit]}</p>
                    {loadUnit !== (initial?.unit ?? "KG") && (weightsKg.length > 0 || step.kg !== null) && (
                        <p role="status" className="text-caption text-ink-2">
                            기준을 바꿔도 적어 둔 중량은 바꿔 계산하지 않아요. 숫자가 맞는지 확인해 주세요.
                        </p>
                    )}
                </div>

                <fieldset className="flex min-w-0 flex-col gap-3">
                    <legend className="mb-1 text-body-sm font-bold text-ink">
                        중량 목록<span className="ml-1 font-normal text-ink-2">(선택)</span>
                    </legend>
                    <p className="text-caption text-ink-2">실제로 있는 중량만 넣어 주세요. 비워 두면 아래 증량 단위만 저장해요.</p>
                    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="장비에 적힌 단위">
                        <span className="text-body-sm text-ink-2">장비에 적힌 단위</span>
                        {UNITS.map((option) => (
                            <ToggleChip key={option} pressed={unit === option} onClick={() => changeUnit(option)} className="min-w-14">
                                {option}
                            </ToggleChip>
                        ))}
                    </div>
                    {unit === "lbs" && <p className="text-caption text-ink-2">lbs로 적으면 kg으로 바꿔서 저장하고, 다시 볼 때는 설정한 무게 단위로 보여 줘요.</p>}

                    <div className="flex flex-col gap-3 rounded-control bg-surface p-3">
                        <p className="text-body-sm text-ink-2">간격이 일정하면 {unit}로 한 번에 넣을 수 있어요.</p>
                        {/* Three in a row leave no room for a unit inside each field on a small phone. */}
                        <div className="grid grid-cols-3 gap-2">
                            <WeightField label="시작 중량" value={range.from} onChange={(from) => edit(setRange)({ ...range, from })} />
                            <WeightField label="끝 중량" value={range.to} onChange={(to) => edit(setRange)({ ...range, to })} />
                            <WeightField label="간격" value={range.gap} onChange={(gap) => edit(setRange)({ ...range, gap })} />
                        </div>
                        <Button variant="secondary" onClick={addRange}>
                            한 번에 넣기
                        </Button>
                    </div>

                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                        <WeightField label="중량 하나" unit={unit} value={single} onChange={edit(setSingle)} onEnter={addSingle} />
                        <Button variant="secondary" className="min-h-13" icon={<Plus className="size-4" aria-hidden />} onClick={addSingle} aria-label="중량 하나 넣기">
                            넣기
                        </Button>
                    </div>

                    {(weightError ?? shown("weights")) && (
                        <p role="alert" className="text-caption text-danger-ink">
                            {weightError ?? shown("weights")}
                        </p>
                    )}

                    {weightsKg.length > 0 && (
                        <>
                            <div className="flex items-center justify-between gap-2">
                                <p aria-live="polite" className="text-body-sm tabular-nums text-ink">
                                    {weightsKg.length}개 넣었어요
                                </p>
                                <Button variant="ghost" className="-mr-2" onClick={() => edit(setWeightsKg)([])}>
                                    모두 지우기
                                </Button>
                            </div>
                            <ul aria-label="넣은 중량" className="flex flex-wrap gap-2">
                                {weightsKg.map((kg) => (
                                    <li key={kg}>
                                        <button
                                            type="button"
                                            aria-label={`${formatWeight(kg, unit)} 빼기`}
                                            onClick={() => edit(setWeightsKg)(weightsKg.filter((other) => other !== kg))}
                                            className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-hairline bg-ground pl-3 pr-2.5 text-body-sm font-medium tabular-nums text-ink hover:border-danger"
                                        >
                                            {formatWeight(kg, unit)}
                                            <X className="size-4 text-ink-3" aria-hidden />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </fieldset>

                <WeightField
                    label="증량 단위"
                    unit={unit}
                    value={step.text}
                    onChange={(text) => edit(setStep)(typedWeight(text, unit))}
                    hint="한 번에 바꿀 수 있는 가장 작은 무게예요."
                    error={shown("step")}
                />

                {isNew && (
                    <div className="flex flex-col gap-2">
                        <ToggleChip
                            pressed={selected}
                            onClick={() => edit(setChosenSelected)(!selected)}
                            className="self-start"
                        >
                            {selected && <Check className="size-4" aria-hidden />}이 운동에 사용하기
                        </ToggleChip>
                        <p className="text-caption text-ink-2">
                            운동마다 사용할 장비를 한 대씩 골라 둘 수 있어요.{" "}
                            {selected && exerciseId !== "" && hasSelected(exerciseId) && "지금 사용 중인 장비 대신 이 장비를 써요."}
                        </p>
                    </div>
                )}
            </div>
        </Sheet>
    )
}

function WeightField({
    label,
    unit,
    value,
    onChange,
    onEnter,
    hint,
    error,
}: {
    label: string
    unit?: WeightUnit
    value: string
    onChange: (text: string) => void
    onEnter?: () => void
    hint?: string
    error?: string
}) {
    return (
        <TextField
            label={label}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            suffix={unit}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
                if (event.key === "Enter") onEnter?.()
            }}
            hint={hint}
            error={error}
        />
    )
}

function ExercisePicker({ exercises, selectedId, onPick }: { exercises: AccountResource<Exercise[]>; selectedId: string; onPick: (id: string) => void }) {
    const [query, setQuery] = useState("")
    const search = useRef<HTMLInputElement>(null)

    useEffect(() => {
        search.current?.focus()
    }, [])

    if (!exercises.data) {
        return exercises.loading ? (
            <div className="flex flex-col gap-2" aria-busy="true">
                <span className="sr-only">운동 목록을 불러오는 중…</span>
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
            </div>
        ) : (
            <Notice tone="danger" title="운동 목록을 불러오지 못했어요">
                <p>적어 둔 내용은 그대로 있어요.</p>
                <Button variant="secondary" className="mt-2" onClick={exercises.reload}>
                    다시 불러오기
                </Button>
            </Notice>
        )
    }

    const found = searchExercises(exercises.data, query)
    return (
        <div className="flex flex-col gap-3">
            <TextField
                ref={search}
                label="운동 검색"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="벤치프레스, 가슴"
                autoComplete="off"
            />
            {found.length === 0 ? (
                <EmptyState title="찾는 운동이 없어요" body="다른 이름이나 부위로 검색해 보세요." />
            ) : (
                <ul className="flex flex-col divide-y divide-hairline">
                    {found.map((item) => (
                        <li key={item.id}>
                            <button
                                type="button"
                                aria-pressed={item.id === selectedId}
                                onClick={() => onPick(item.id)}
                                className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left hover:bg-surface"
                            >
                                <span className="min-w-0">
                                    <span className="block text-body font-medium text-ink">{item.name}</span>
                                    <span className="block text-caption text-ink-2">
                                        {muscleLabel(item.primaryMuscle)} · {equipmentLabel(item.equipment)}
                                    </span>
                                </span>
                                {item.id === selectedId && <Check className="size-5 shrink-0 text-brand" aria-hidden />}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
