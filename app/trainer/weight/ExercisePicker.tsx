"use client"

import { useEffect, useRef, useState } from "react"
import { Button, Surface, TextField } from "@/components/ui"
import { ResourceView } from "../shared"
import type { AccountResource } from "../useAccountResource"
import type { Exercise } from "./weightApi"

const MAX_MATCHES = 8

const plain = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/g, "")

export function findExercises(exercises: readonly Exercise[], query: string): Exercise[] {
    const wanted = plain(query)
    if (wanted === "") return []
    return exercises.filter(({ name, nameEn }) => [name, nameEn ?? ""].some((text) => plain(text).includes(wanted)))
}

/** The search runs on the loaded list only. What is typed is never sent. */
export function ExercisePicker({
    catalog,
    prescribed,
    onPick,
    onCancel,
}: {
    catalog: AccountResource<Exercise[]>
    /** Exercises that already have a prescription: picking one opens it. */
    prescribed: ReadonlySet<string>
    onPick: (exercise: Exercise) => void
    onCancel: () => void
}) {
    const heading = useRef<HTMLHeadingElement>(null)
    const [query, setQuery] = useState("")

    useEffect(() => {
        heading.current?.focus()
    }, [])

    return (
        <Surface className="flex flex-col gap-4">
            <h3 ref={heading} tabIndex={-1} className="text-title-sm font-bold text-ink outline-none">
                어떤 운동을 처방할까요?
            </h3>
            <ResourceView resource={catalog} errorTitle="운동 목록을 불러오지 못했어요">
                {(exercises) => {
                    const found = findExercises(exercises, query)
                    return (
                        <>
                            <TextField
                                type="search"
                                label="운동 찾기"
                                hint="운동 이름을 적고 목록에서 고르세요."
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                maxLength={100}
                                autoComplete="off"
                                enterKeyHint="search"
                            />
                            {plain(query) !== "" && (
                                <p role="status" className="text-caption text-ink-2 tabular-nums">
                                    {found.length === 0
                                        ? "찾는 운동이 없어요. 다른 이름으로 찾아 주세요."
                                        : found.length > MAX_MATCHES
                                          ? `${found.length}개 중 ${MAX_MATCHES}개예요. 이름을 더 적으면 좁혀져요.`
                                          : `${found.length}개를 찾았어요.`}
                                </p>
                            )}
                            {found.length > 0 && (
                                <ul className="flex flex-col gap-2">
                                    {found.slice(0, MAX_MATCHES).map((exercise) => (
                                        <li key={exercise.id}>
                                            <Button block className="justify-start text-left" onClick={() => onPick(exercise)}>
                                                <span className="min-w-0 flex-1 break-words">
                                                    {exercise.name}
                                                    {exercise.nameEn && (
                                                        <span className="block text-caption font-normal text-ink-2">{exercise.nameEn}</span>
                                                    )}
                                                </span>
                                                {prescribed.has(exercise.id) && <span className="text-caption font-normal text-ink-2">처방 있음</span>}
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </>
                    )
                }}
            </ResourceView>
            <Button onClick={onCancel}>취소</Button>
        </Surface>
    )
}
