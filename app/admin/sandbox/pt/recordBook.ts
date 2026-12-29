"use client"

import { useState } from "react"
import { kstClock } from "@/app/pt-calendar/calendar"
import type { Outcome } from "@/app/trainer/members/useMembershipAction"
import { dayText, shareErrorStatus } from "@/app/trainer/shares/shareText"
import type { WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import type { DietLogRequest } from "@/types/project"
import type { PtApi } from "./api"
import { type MealDraft, newMeal, newWorkout, type WorkoutDraft } from "./recordDraft"
import { isUnanswered, useSingleFlight } from "./resource"

export type RecordKind = "WORKOUT" | "DIET"

export const KIND_LABEL: Record<RecordKind, string> = { WORKOUT: "운동", DIET: "식단" }

/** Which of the member's own records are on screen. */
export interface RecordView {
    kind: RecordKind
    date: string
    page: number
}

/** A record that was sent while its answer never came or could not be read. */
export interface UnsureRecord {
    kind: RecordKind
    date: string
    name: string
    notice: Outcome
}

/** Where a record shows up. The day is only about meals, so a workout leaves it alone. */
export const placeOf = ({ kind, date }: Pick<UnsureRecord, "kind" | "date">): Partial<RecordView> =>
    kind === "DIET" ? { kind, date } : { kind, page: 0 }

export const refusedText = (cause: unknown): string => {
    const status = shareErrorStatus(cause)
    if (status === 400) return "저장되지 않았어요. 입력한 값을 확인한 뒤 다시 저장해 주세요."
    if (status === 429) return "요청이 많아 저장되지 않았어요. 잠시 뒤 다시 저장해 주세요."
    return "저장되지 않았어요. 잠시 뒤 다시 저장해 주세요."
}

/**
 * Creating the member's own records, one at a time. The server cannot recognise a request that comes twice, so an
 * uncertain one is never sent again by itself: nothing can be saved until the member has looked and said what they found.
 * Keep it above everything that a reload or another partner takes off the screen, or that knowledge is lost.
 */
export function useRecordBook(api: PtApi) {
    const { busy: saving, run } = useSingleFlight()
    const [view, setView] = useState<RecordView>(() => ({ kind: "WORKOUT", date: kstClock().date, page: 0 }))
    const [round, setRound] = useState(0)
    const [writing, setWriting] = useState(false)
    const [workout, setWorkout] = useState<WorkoutDraft>(() => newWorkout(kstClock().date))
    const [meal, setMeal] = useState<MealDraft>(() => newMeal(kstClock().date))
    const [unsure, setUnsure] = useState<UnsureRecord | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const reload = () => setRound((n) => n + 1)
    const show = (patch: Partial<RecordView>) => setView((current) => ({ ...current, ...patch }))

    const clear = (kind: RecordKind) => {
        const today = kstClock().date
        if (kind === "WORKOUT") setWorkout(newWorkout(today))
        else setMeal(newMeal(today))
        setWriting(false)
    }

    const save = (record: Omit<UnsureRecord, "notice">, send: () => Promise<string>) =>
        run(async () => {
            if (unsure) return
            const { kind, date, name } = record
            const label = `${dayText(date)} ${KIND_LABEL[kind]} ‘${name}’`
            setOutcome(null)
            try {
                await send()
                clear(kind)
                setOutcome({
                    tone: "info",
                    text: `${label} 기록을 저장했어요. 아직 공유되지 않았어요. 아래 목록에서 미리보기로 확인한 뒤 공유해 주세요.`,
                })
            } catch (cause) {
                if (!isUnanswered(cause)) {
                    setOutcome({ tone: "danger", text: refusedText(cause) })
                    return
                }
                setUnsure({
                    ...record,
                    notice: {
                        tone: "danger",
                        text: `${label} 기록이 저장됐는지 확인하지 못했어요. 두 번 저장되지 않게 다시 보내지 않았어요. 아래 목록에 있는지 먼저 확인해 주세요.`,
                    },
                })
            }
            // Either way the list is read again, from where the record has to be.
            show(placeOf(record))
            reload()
        })

    return {
        view,
        /** Changes with every reload, so it belongs into the key of whatever shows the records. */
        round,
        reload,
        show,
        writing,
        toggleWriting: () => setWriting((open) => !open),
        workout,
        setWorkout,
        meal,
        setMeal,
        saving,
        saveWorkout: (body: WorkoutSaveRequest) =>
            save({ kind: "WORKOUT", date: body.workoutDate, name: body.sets[0].exerciseNameSnapshot }, () =>
                api.createWorkout(body),
            ),
        saveMeal: (body: DietLogRequest) =>
            save({ kind: "DIET", date: body.logDate, name: body.foodName }, () => api.createMeal(body)),
        unsure,
        /** What the member found in the list. A record that is missing is still only sent by the save button. */
        settle: (found: boolean) => {
            if (!unsure) return
            if (found) clear(unsure.kind)
            setOutcome({
                tone: "info",
                text: found
                    ? "이미 저장된 기록이에요. 다시 저장하지 않았어요."
                    : "입력한 내용은 그대로 있어요. 저장하려면 저장 버튼을 다시 눌러 주세요.",
            })
            setUnsure(null)
        },
        outcome,
        clearOutcome: () => setOutcome(null),
    }
}

export type RecordBook = ReturnType<typeof useRecordBook>
