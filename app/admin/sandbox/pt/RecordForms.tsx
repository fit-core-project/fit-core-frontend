"use client"

import { useState, type ComponentProps, type FormEvent, type ReactNode } from "react"
import { kstClock } from "@/app/pt-calendar/calendar"
import { ResourceView } from "@/app/trainer/shared"
import type { WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import type { DietLogRequest } from "@/types/project"
import { Button, Surface, TextField, ToggleChip } from "@/components/ui"
import { mealLabel } from "@/utils/displayLabels"
import { MEAL_TYPES } from "@/utils/quicklogDraft"
import type { PtApi } from "./api"
import type { CatalogExercise } from "./parse"
import {
    type Checked,
    checkMeal,
    checkWorkout,
    type MealDraft,
    type Problems,
    type WorkoutDraft,
} from "./recordDraft"
import { useServerState } from "./resource"

const MAX_MATCHES = 8

interface FormProps<T, B> {
    draft: T
    onChange: (draft: T) => void
    /** Something else is on its way, so saving has to wait. */
    locked: boolean
    saving: boolean
    onSave: (body: B) => void
}

/** Problems are shown from the first attempt on, and nothing is sent while there is one. */
export function useAttempt<T, B>({ problems, body }: Checked<T, B>, ready: boolean, onSave: (body: B) => void) {
    const [tried, setTried] = useState(false)
    const submit = (event: FormEvent) => {
        event.preventDefault()
        setTried(true)
        if (ready && body !== null) onSave(body)
    }
    const shown: Problems<T> = tried ? problems : {}
    return { shown, submit }
}

function FormShell({
    title,
    saveLabel,
    locked,
    saving,
    onSubmit,
    children,
}: {
    title: string
    saveLabel: string
    locked: boolean
    saving: boolean
    onSubmit: (event: FormEvent) => void
    children: ReactNode
}) {
    return (
        <Surface>
            <form onSubmit={onSubmit} noValidate aria-label={title}>
                {/* What is on its way must stay what is on screen. */}
                <fieldset disabled={saving} className="flex min-w-0 flex-col gap-3">
                    {children}
                    <p className="text-caption text-ink-2">저장해도 공유되지 않아요. 공유는 저장한 뒤 따로 골라요.</p>
                    <Button type="submit" variant="primary" block disabled={locked} loading={saving}>
                        {saveLabel}
                    </Button>
                </fieldset>
            </form>
        </Surface>
    )
}

export function WorkoutForm({
    api,
    draft,
    onChange,
    locked,
    saving,
    onSave,
}: FormProps<WorkoutDraft, WorkoutSaveRequest> & { api: PtApi }) {
    const today = kstClock().date
    const { shown, submit } = useAttempt(checkWorkout(draft, today), !locked && !saving, onSave)
    const field = (key: Exclude<keyof WorkoutDraft, "exercise">): ComponentProps<"input"> & { error?: string } => ({
        value: draft[key],
        error: shown[key],
        onChange: (event) => onChange({ ...draft, [key]: event.target.value }),
        autoComplete: "off",
    })
    return (
        <FormShell title="운동 직접 기록" saveLabel="운동 저장" locked={locked} saving={saving} onSubmit={submit}>
            <TextField label="운동한 날" type="date" max={today} {...field("date")} />
            {draft.exercise ? (
                <div className="flex items-center gap-3">
                    <p className="min-w-0 flex-1">
                        <span className="block text-body-sm font-bold text-ink">고른 운동</span>
                        <span className="block text-body break-words text-ink">{draft.exercise.name}</span>
                    </p>
                    <Button onClick={() => onChange({ ...draft, exercise: null })}>운동 바꾸기</Button>
                </div>
            ) : (
                <ExerciseSearch
                    api={api}
                    error={shown.exercise}
                    onPick={(exercise) => onChange({ ...draft, exercise })}
                />
            )}
            <div className="grid grid-cols-2 gap-2">
                <TextField label="세트 수" suffix="세트" inputMode="numeric" {...field("sets")} />
                <TextField label="세트당 횟수" suffix="회" inputMode="numeric" {...field("reps")} />
            </div>
            <TextField
                label="무게"
                optional
                suffix="kg"
                hint="맨몸 운동이면 비워 두세요. 모든 세트에 같은 횟수와 무게가 저장돼요."
                inputMode="decimal"
                {...field("weightKg")}
            />
            <div className="grid grid-cols-2 gap-2">
                <TextField label="운동 시간" suffix="분" inputMode="numeric" {...field("minutes")} />
                <TextField label="세트 사이 휴식" optional suffix="초" inputMode="numeric" {...field("restSec")} />
            </div>
        </FormShell>
    )
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, "")

/** Only a catalog exercise can be picked: the server hides the name of any other one from the trainer. */
export function ExerciseSearch({
    api,
    error,
    onPick,
}: {
    api: Pick<PtApi, "exercises">
    error?: string
    onPick: (exercise: CatalogExercise) => void
}) {
    const catalog = useServerState("catalog", api.exercises)
    const [query, setQuery] = useState("")
    const wanted = plain(query)
    return (
        <div className="flex min-w-0 flex-col gap-2">
            <TextField
                label="운동 찾기"
                hint="이름을 입력하고 목록에서 골라 주세요."
                error={error}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                // Enter belongs to the search here and must not save the form.
                onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
                autoComplete="off"
            />
            <ResourceView resource={catalog} errorTitle="운동 목록을 불러오지 못했어요">
                {(exercises) => {
                    if (wanted === "") return null
                    const matches = exercises.filter(({ name, nameEn }) =>
                        [name, nameEn ?? ""].some((text) => plain(text).includes(wanted)),
                    )
                    return (
                        <>
                            <p role="status" className="text-caption text-ink-2">
                                {matches.length === 0
                                    ? "찾는 운동이 없어요. 다른 이름으로 찾아 주세요."
                                    : matches.length > MAX_MATCHES
                                      ? `${matches.length}개 중 ${MAX_MATCHES}개예요. 이름을 더 입력하면 좁혀져요.`
                                      : `${matches.length}개를 찾았어요.`}
                            </p>
                            <ul className="flex flex-col gap-1">
                                {matches.slice(0, MAX_MATCHES).map((exercise) => (
                                    <li key={exercise.id}>
                                        <Button block className="justify-start text-left" onClick={() => onPick(exercise)}>
                                            <span className="min-w-0 break-words">
                                                {exercise.name}
                                                {exercise.nameEn && (
                                                    <span className="block text-caption font-normal text-ink-2">
                                                        {exercise.nameEn}
                                                    </span>
                                                )}
                                            </span>
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )
                }}
            </ResourceView>
        </div>
    )
}

export function MealForm({ draft, onChange, locked, saving, onSave }: FormProps<MealDraft, DietLogRequest>) {
    const today = kstClock().date
    const { shown, submit } = useAttempt(checkMeal(draft, today), !locked && !saving, onSave)
    const field = (key: Exclude<keyof MealDraft, "mealType">): ComponentProps<"input"> & { error?: string } => ({
        value: draft[key],
        error: shown[key],
        onChange: (event) => onChange({ ...draft, [key]: event.target.value }),
        autoComplete: "off",
    })
    return (
        <FormShell title="식단 직접 기록" saveLabel="식단 저장" locked={locked} saving={saving} onSubmit={submit}>
            <TextField label="먹은 날" type="date" max={today} {...field("date")} />
            <TextField label="음식 이름" maxLength={255} {...field("foodName")} />
            <div className="flex flex-col gap-2">
                <p className="text-body-sm font-bold text-ink">
                    끼니 <span className="font-normal text-ink-2">(선택)</span>
                </p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="끼니">
                    {MEAL_TYPES.map((type) => (
                        <ToggleChip
                            key={type}
                            pressed={draft.mealType === type}
                            onClick={() => onChange({ ...draft, mealType: draft.mealType === type ? null : type })}
                        >
                            {mealLabel(type)}
                        </ToggleChip>
                    ))}
                </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
                <TextField label="먹은 양" optional suffix="g" inputMode="decimal" {...field("amountG")} />
                <TextField label="칼로리" suffix="kcal" inputMode="numeric" {...field("kcal")} />
            </div>
            <p className="text-caption text-ink-2">칼로리를 비워 두면 탄수화물·단백질·지방으로 계산해요.</p>
            <div className="grid grid-cols-3 gap-2">
                <TextField label="탄수화물" suffix="g" inputMode="decimal" {...field("carbsG")} />
                <TextField label="단백질" suffix="g" inputMode="decimal" {...field("proteinG")} />
                <TextField label="지방" suffix="g" inputMode="decimal" {...field("fatG")} />
            </div>
        </FormShell>
    )
}
