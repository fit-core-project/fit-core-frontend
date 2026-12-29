"use client"

import { useCallback, useRef, useState, type FormEvent } from "react"
import { type PendingRequest, requestFor } from "@/app/coaching/coachingLogic"
import { Button, Notice, Skeleton, TextAreaField } from "@/components/ui"
import { formatKstDateTime } from "../format"
import { useAccountResource } from "../useAccountResource"
import deskApi, { type Note, NOTE_MAX_LENGTH } from "./deskApi"
import { classifyDeskError, deskErrorMessage, isUnknown } from "./deskModel"

/** The trainer's own notes about one member. Closed until opened, so a list on screen shows nobody's notes. */
export function MemberNotes({ accountId, linkId, name }: { accountId: string; linkId: string; name: string }) {
    const [open, setOpen] = useState(false)
    const action = open ? "메모 닫기" : "메모 보기"
    return (
        <div role="group" aria-label={`${name}, 메모`} className="flex min-w-0 basis-full flex-col gap-3">
            <Button variant="ghost" className="self-start" aria-expanded={open} aria-label={`${name}, ${action}`} onClick={() => setOpen(!open)}>
                {action}
            </Button>
            {open && <Notes accountId={accountId} linkId={linkId} />}
        </div>
    )
}

function Notes({ accountId, linkId }: { accountId: string; linkId: string }) {
    const load = useCallback((id: string) => deskApi.listNotes(id, linkId), [linkId])
    const notes = useAccountResource(accountId, load)
    /** What is being written. Component state only: it is about somebody's body or health. */
    const [draft, setDraft] = useState("")
    const [editingId, setEditingId] = useState<string | null>(null)
    const [deletingId, setDeletingId] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    /** `busy` is known one render later, too late for the second press of a double tap. */
    const running = useRef(false)
    const [error, setError] = useState<string | null>(null)
    const request = useRef<PendingRequest | null>(null)
    const body = draft.trim()
    /** Always the note as it was read last, so its version is the one the trainer sees. Gone when it was deleted elsewhere. */
    const editing = notes.data?.find(({ id }) => id === editingId)

    const run = async (change: () => Promise<void>) => {
        if (running.current) return
        running.current = true
        setBusy(true)
        setError(null)
        try {
            await change()
        } catch (cause) {
            const kind = classifyDeskError(cause)
            setError(deskErrorMessage(kind))
            // A change that was not answered cannot be told from a refused one without reading again.
            if (kind === "conflict" || kind === "notFound" || isUnknown(kind)) notes.reload()
        }
        running.current = false
        setBusy(false)
        setDeletingId(null)
    }

    const save = (event: FormEvent) => {
        event.preventDefault()
        if (!body) return
        void run(async () => {
            let saved: Note
            if (editing) {
                saved = await deskApi.editNote(accountId, linkId, editing, body)
            } else {
                request.current = requestFor(request.current, body)
                saved = await deskApi.addNote(accountId, linkId, request.current.requestId, body)
                request.current = null
            }
            notes.mutate((rows) => [saved, ...rows.filter(({ id }) => id !== saved.id)])
            setDraft("")
            setEditingId(null)
        })
    }

    if (notes.data === null) {
        return notes.error ? (
            <Notice tone="danger">
                <p>{notes.error === "notFound" ? "메모를 열 수 없어요. 연결이 끝났거나 아직 메모를 지원하지 않는 서버예요." : deskErrorMessage(notes.error)}</p>
                <Button className="mt-2" onClick={notes.reload}>
                    메모 다시 불러오기
                </Button>
            </Notice>
        ) : (
            <Skeleton className="h-24 w-full" />
        )
    }

    return (
        <div className="flex flex-col gap-3">
            <form className="flex flex-col gap-2" onSubmit={save}>
                <TextAreaField
                    label={editing ? "메모 고치기" : "새 메모"}
                    hint="나만 볼 수 있어요. 연결을 끊으면 다시 볼 수 없어요."
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    maxLength={NOTE_MAX_LENGTH}
                    readOnly={busy}
                    autoComplete="off"
                />
                <div className="flex gap-2">
                    <Button type="submit" variant="primary" loading={busy && deletingId === null} disabled={!body}>
                        메모 저장
                    </Button>
                    {editing && (
                        <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => {
                                setEditingId(null)
                                setDraft("")
                            }}
                        >
                            고치기 취소
                        </Button>
                    )}
                </div>
            </form>
            {error && <Notice tone="danger">{error}</Notice>}
            {notes.data.length > 0 && (
                <ul aria-label="저장한 메모" className="flex flex-col divide-y divide-hairline">
                    {notes.data.map((note) => {
                        const when = formatKstDateTime(note.updatedAt)
                        return (
                            <li key={note.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                                <p className="text-body-sm break-words whitespace-pre-wrap text-ink">{note.body}</p>
                                <div className="flex flex-wrap items-center gap-1">
                                    <span className="mr-auto text-caption text-ink-2 tabular-nums">{when}</span>
                                    {deletingId === note.id ? (
                                        <>
                                            <Button variant="ghost" disabled={busy} onClick={() => setDeletingId(null)}>
                                                남겨 두기
                                            </Button>
                                            <Button
                                                variant="danger"
                                                loading={busy}
                                                onClick={() =>
                                                    void run(async () => {
                                                        await deskApi.deleteNote(accountId, linkId, note)
                                                        notes.mutate((rows) => rows.filter(({ id }) => id !== note.id))
                                                    })
                                                }
                                            >
                                                메모 지우기
                                            </Button>
                                        </>
                                    ) : (
                                        <>
                                            <Button
                                                variant="ghost"
                                                disabled={busy}
                                                aria-label={`${when} 메모 고치기`}
                                                onClick={() => {
                                                    setEditingId(note.id)
                                                    setDraft(note.body)
                                                }}
                                            >
                                                고치기
                                            </Button>
                                            <Button
                                                variant="danger-ghost"
                                                disabled={busy || editing !== undefined}
                                                aria-label={`${when} 메모 지우기`}
                                                onClick={() => setDeletingId(note.id)}
                                            >
                                                지우기
                                            </Button>
                                        </>
                                    )}
                                </div>
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}
