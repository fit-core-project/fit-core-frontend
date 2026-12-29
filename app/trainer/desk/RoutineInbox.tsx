"use client"

import { useRef, useState } from "react"
import { Button, ButtonLink, Notice, Section, Surface } from "@/components/ui"
import trainerApi from "../api"
import { formatKstDateTime } from "../format"
import { ConfirmSheet, RoutinePreviewList } from "../shared"
import { useAccountResource } from "../useAccountResource"
import deskApi, { type InboxItem } from "./deskApi"
import { classifyDeskError, deskErrorMessage, isUnknown } from "./deskModel"

type Received = InboxItem & { trainer: string }

/** Undecided routines of every connected trainer. A server without the desk has none, and says so with a 404. */
async function loadInbox(accountId: string): Promise<Received[]> {
    const links = await trainerApi.listLinks(accountId)
    const found = await Promise.all(
        links.map(async ({ linkId, partnerAlias }) => {
            try {
                return (await deskApi.inbox(accountId, linkId)).map((item) => ({ ...item, trainer: partnerAlias }))
            } catch (cause) {
                if (["unsupported", "notFound"].includes(classifyDeskError(cause))) return []
                throw cause
            }
        }),
    )
    return found.flat().sort((a, b) => b.sentAt.localeCompare(a.sentAt))
}

/** Routines a trainer sent straight to this member. Nothing is put among their routines before they press save. */
export function RoutineInbox({ accountId }: { accountId: string }) {
    const inbox = useAccountResource(accountId, loadInbox)
    const [saving, setSaving] = useState<Received | null>(null)
    const [busy, setBusy] = useState(false)
    /** `busy` is known one render later, too late for the second press of a double tap. */
    const running = useRef(false)
    const [outcome, setOutcome] = useState<{ tone: "info" | "danger"; text: string; saved?: boolean } | null>(null)

    const run = async (item: Received, change: () => Promise<{ text: string; saved?: boolean }>) => {
        if (running.current) return
        running.current = true
        setBusy(true)
        setOutcome(null)
        try {
            const done = await change()
            inbox.mutate((rows) => rows.filter(({ id }) => id !== item.id))
            setOutcome({ tone: "info", ...done })
        } catch (cause) {
            const kind = classifyDeskError(cause)
            setOutcome({ tone: "danger", text: kind === "notFound" ? "트레이너가 보내기를 취소했거나 연결이 끝난 루틴이에요." : deskErrorMessage(kind) })
            if (kind === "notFound" || kind === "conflict" || isUnknown(kind)) inbox.reload()
        }
        running.current = false
        setBusy(false)
        setSaving(null)
    }

    const rows = inbox.data ?? []
    if (rows.length === 0 && !outcome) {
        // Nothing sent is the ordinary case and needs no words. A failure does: a routine may be waiting.
        if (!inbox.error || inbox.error === "notFound" || inbox.error === "forbidden") return null
        return (
            <Notice tone="danger">
                <p>트레이너가 보낸 루틴이 있는지 확인하지 못했어요.</p>
                <Button className="mt-2" loading={inbox.loading} onClick={inbox.reload}>
                    받은 루틴 다시 확인
                </Button>
            </Notice>
        )
    }

    return (
        <Section title="트레이너가 보낸 루틴">
            {outcome && (
                <Notice tone={outcome.tone}>
                    <p>{outcome.text}</p>
                    {outcome.saved && (
                        <ButtonLink href="/workout#saved" variant="secondary" className="mt-2">
                            저장 루틴 보기
                        </ButtonLink>
                    )}
                </Notice>
            )}
            {rows.map((item) => {
                const name = `${item.trainer} 트레이너가 ${formatKstDateTime(item.sentAt)}에 보낸 루틴`
                return (
                    <Surface key={item.id} className="flex flex-col gap-4">
                        <div>
                            <h3 className="text-body font-bold break-words text-ink">{item.trainer} 트레이너</h3>
                            <p className="mt-0.5 text-body-sm text-ink-2 tabular-nums">
                                {[formatKstDateTime(item.sentAt), `${item.blocks.length}개 운동`, item.totalEstimatedTime > 0 && `약 ${item.totalEstimatedTime}분`]
                                    .filter(Boolean)
                                    .join(" · ")}
                            </p>
                        </div>
                        <details>
                            <summary className="flex min-h-11 cursor-pointer items-center text-body-sm font-bold text-ink">운동 내용 보기</summary>
                            <RoutinePreviewList blocks={item.blocks} label={`${name}의 운동`} />
                        </details>
                        <div className="grid grid-cols-2 gap-2">
                            <Button
                                variant="secondary"
                                size="lg"
                                disabled={busy}
                                aria-label={`${name} 받지 않기`}
                                onClick={() => void run(item, async () => (await deskApi.decline(accountId, item), { text: "이 루틴을 받지 않았어요." }))}
                            >
                                받지 않기
                            </Button>
                            <Button variant="primary" size="lg" disabled={busy} aria-label={`${name} 저장하기`} onClick={() => setSaving(item)}>
                                내 루틴으로 저장
                            </Button>
                        </div>
                    </Surface>
                )
            })}
            <ConfirmSheet
                open={saving !== null}
                title="이 루틴을 저장할까요?"
                description={saving ? `${saving.trainer} 트레이너가 보낸 루틴이에요.` : ""}
                confirmLabel="루틴 저장하기"
                busy={busy}
                onConfirm={() =>
                    saving &&
                    void run(saving, async () => {
                        await deskApi.accept(accountId, saving)
                        return { text: "내 루틴에 저장했어요. 무게는 비어 있으니 운동할 때 정해 주세요.", saved: true }
                    })
                }
                onClose={() => {
                    if (!busy) setSaving(null)
                }}
            >
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    <li>루틴이 내 저장 루틴에 복사돼요. 트레이너가 원본을 바꿔도 내 루틴은 그대로예요.</li>
                    <li>무게는 들어 있지 않아요. 저장한 뒤 내 무게를 정해 주세요.</li>
                    <li>루틴을 저장해도 내 운동·식단 기록은 공유되지 않아요.</li>
                </ul>
            </ConfirmSheet>
        </Section>
    )
}
