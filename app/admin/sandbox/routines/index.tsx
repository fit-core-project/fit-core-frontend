"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { MemberBudget } from "@/app/ai-budget/contract"
import { canUse, dayLabel, LOCK_COPY, memberLock, remainingLabel } from "@/app/ai-budget/memberBudget"
import { draftInvalidReason } from "@/app/routine/draft/draftEditing"
import { RefreshButton, ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Notice, Section } from "@/components/ui"
import type { RoutineDraft } from "@/types/routine"
import { generateFailedReasonLabel } from "@/utils/displayLabels"
import { PERSONA_LABEL, type Persona } from "../_lib/sandboxContract"
import type { PersonaSession } from "../_lib/sandboxSession"
import { generateDraft, loadBudget, loadSaved, saveDraft } from "./routinesApi"
import { cancelledMessage, DEFAULT_SETTINGS, generateFailure, saveRefusal, toRequest, type Message } from "./routinesModel"
import { DraftCard, SavedList, SavedSheet } from "./RoutineViews"
import { SettingsForm } from "./SettingsForm"

export interface SandboxRoutinesProps {
    session: PersonaSession
    persona: Persona
}

/** Another entry into a persona starts from nothing: no settings, draft or list of the previous one. */
export default function SandboxRoutines({ session, persona }: SandboxRoutinesProps) {
    return <Routines key={session.id} session={session} persona={persona} />
}

/** The routine on screen and what is known about saving it. It exists only here until the owner saves it. */
interface Made {
    routine: RoutineDraft
    savedId: string | null
    /** The answer to a save was lost. Only the list can tell whether it was saved. */
    unsure: boolean
    refusal: string | null
}

const made = (routine: RoutineDraft, patch: Partial<Made> = {}): Made => ({ routine, savedId: null, unsure: false, refusal: null, ...patch })

/** Settings → generate → save → read back. Generating and saving start only from their own button, one at a time. */
function Routines({ session, persona }: SandboxRoutinesProps) {
    const [settings, setSettings] = useState(DEFAULT_SETTINGS)
    const [draft, setDraft] = useState<Made | null>(null)
    const [busy, setBusy] = useState<"generate" | "save" | null>(null)
    const [message, setMessage] = useState<Message | null>(null)
    const [pages, setPages] = useState(1)
    const [openId, setOpenId] = useState<string | null>(null)
    /** Set before the first await, so a second tap cannot send a second paid request. */
    const running = useRef(false)
    const waiting = useRef<AbortController | null>(null)

    const budget = useAccountResource(
        session.id,
        useCallback(() => loadBudget(session), [session]),
    )
    const saved = useAccountResource(
        session.id,
        useCallback(() => loadSaved(session, pages), [session, pages]),
    )
    useEffect(() => () => waiting.current?.abort(), [])

    const allowed = budget.data !== null && !budget.loading && budget.error === null && canUse(budget.data, ["ROUTINE"])
    const hasTargets = settings.targetMuscles.length > 0
    const savedId = draft && (draft.savedId ?? saved.data?.items.find((item) => item.draftId === draft.routine.routineDraftId)?.finalId ?? null)

    const generate = async () => {
        if (running.current || !allowed || !hasTargets) return
        running.current = true
        const controller = new AbortController()
        waiting.current = controller
        setBusy("generate")
        setMessage(null)
        let sent = false
        let failure: Message | null = null
        try {
            const routine = await generateDraft(session, toRequest(settings), controller.signal, () => {
                sent = true
            })
            if (routine.generationStatus === "failed") {
                const body = `${generateFailedReasonLabel(routine.statusReasonCode)} 부위나 장비를 바꾼 뒤 다시 만들어 보세요.`
                failure = { tone: "danger", title: "루틴을 만들 수 없어요", body }
            } else {
                setDraft(made(routine))
            }
        } catch (cause) {
            failure = controller.signal.aborted ? cancelledMessage(sent) : generateFailure(cause, sent)
        }
        running.current = false
        waiting.current = null
        setBusy(null)
        setMessage(failure)
        budget.reload()
    }

    const save = async () => {
        if (running.current || !draft) return
        const { routine } = draft
        running.current = true
        setBusy("save")
        setDraft(made(routine))
        let result: Made
        try {
            const finalId = await saveDraft(session, routine)
            result = made(routine, { savedId: finalId })
            setOpenId(finalId)
        } catch (cause) {
            const refusal = saveRefusal(cause)
            result = made(routine, { refusal, unsure: refusal === null })
        }
        running.current = false
        setBusy(null)
        setDraft(result)
        if (result.refusal === null) saved.reload()
    }

    return (
        <div className="page-stack">
            <div inert={busy === "generate"} className="page-stack">
                <SettingsForm settings={settings} onChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))} />
            </div>

            <Section title="AI로 만들기" action={<RefreshButton resource={budget} label="오늘 남은 AI 횟수" />}>
                <ResourceView resource={budget} errorTitle="오늘 남은 AI 횟수를 확인하지 못했어요">
                    {(data) => <Allowance budget={data} />}
                </ResourceView>
                <Notice title="실제 AI를 불러요">
                    {PERSONA_LABEL[persona]}의 하루 횟수를 쓰고, 비용은 실제 선불 공용 예산에서 나가요. 하루 횟수는 역할마다 따로 세요.
                </Notice>
                {!hasTargets && <p className="text-body-sm text-ink-2">운동할 부위를 하나 이상 고르세요.</p>}
                {draft && savedId === null && <p className="text-body-sm text-ink-2">새로 만들면 아직 저장하지 않은 아래 루틴은 사라져요.</p>}
                <Button
                    variant="primary"
                    size="lg"
                    block
                    loading={busy === "generate"}
                    disabled={busy !== null || !allowed || !hasTargets}
                    onClick={() => void generate()}
                >
                    AI 루틴 만들기
                </Button>
                {busy === "generate" && (
                    <div className="flex items-center justify-between gap-3">
                        <p role="status" className="text-body-sm text-ink-2">
                            루틴을 만들고 있어요. 1분 넘게 걸릴 수 있어요.
                        </p>
                        <Button variant="ghost" className="shrink-0" onClick={() => waiting.current?.abort()}>
                            그만 기다리기
                        </Button>
                    </div>
                )}
                {message && (
                    <Notice tone={message.tone} title={message.title}>
                        <p>{message.body}</p>
                        {draft && <p>앞서 만든 루틴은 아래에 그대로 있어요.</p>}
                    </Notice>
                )}
            </Section>

            {draft && (
                <DraftCard key={draft.routine.routineDraftId} draft={draft.routine}>
                    <SaveArea draft={draft} savedId={savedId} saved={saved} busy={busy} onSave={() => void save()} onOpen={setOpenId} />
                </DraftCard>
            )}

            <Section title={`${PERSONA_LABEL[persona]}의 저장한 루틴`} action={<RefreshButton resource={saved} label="저장한 루틴" />}>
                <ResourceView resource={saved} errorTitle="저장한 루틴을 불러오지 못했어요">
                    {({ items, hasMore }) =>
                        items.length === 0 ? (
                            <EmptyState title="저장한 루틴이 아직 없어요" body="AI로 만든 루틴을 저장하면 여기에 나와요." />
                        ) : (
                            <>
                                <SavedList items={items} onOpen={setOpenId} />
                                {hasMore && (
                                    <Button
                                        variant="ghost"
                                        block
                                        loading={saved.loading}
                                        onClick={() => {
                                            setPages(pages + 1)
                                            saved.reload()
                                        }}
                                    >
                                        더 보기
                                    </Button>
                                )}
                            </>
                        )
                    }
                </ResourceView>
            </Section>

            {openId && <SavedSheet key={openId} session={session} finalId={openId} onClose={() => setOpenId(null)} />}
        </div>
    )
}

function Allowance({ budget }: { budget: MemberBudget }) {
    const lock = memberLock(budget)
    if (lock) return <Notice title={LOCK_COPY[lock].title}>{LOCK_COPY[lock].body}</Notice>
    return (
        <p role="status" className="text-body-sm tabular-nums text-ink">
            AI 루틴 만들기 <strong className="font-bold">{remainingLabel(budget, "ROUTINE")}</strong> · {dayLabel(budget.dayKst)} 기준
        </p>
    )
}

interface SaveAreaProps {
    draft: Made
    savedId: string | null
    saved: { loading: boolean; error: unknown; reload: () => void }
    busy: "generate" | "save" | null
    onSave: () => void
    onOpen: (finalId: string) => void
}

function SaveArea({ draft, savedId, saved, busy, onSave, onOpen }: SaveAreaProps) {
    if (savedId !== null) {
        return (
            <Notice title="저장한 루틴이에요">
                <p>{draft.unsure ? "저장 응답은 받지 못했지만 저장한 루틴 목록에 있어요." : "이 역할의 저장한 루틴 목록에서 다시 볼 수 있어요."}</p>
                <Button className="mt-2" onClick={() => onOpen(savedId)}>
                    저장된 내용 보기
                </Button>
            </Notice>
        )
    }
    const invalid = draftInvalidReason(draft.routine.routineBlocks) !== null
    // A second save waits for the list, which may already have this routine.
    const checking = draft.unsure && (saved.loading || saved.error !== null)
    return (
        <div className="flex flex-col gap-3">
            {invalid && (
                <Notice tone="danger" title="이 루틴은 저장할 수 없어요">
                    운동이나 세트 값이 저장할 수 있는 범위를 벗어났어요. 조건을 바꿔 새로 만들어 주세요.
                </Notice>
            )}
            {draft.refusal && (
                <Notice tone="danger" title="저장하지 못했어요">
                    {draft.refusal}
                </Notice>
            )}
            {draft.unsure && <Unsure saved={saved} />}
            <Button variant="primary" size="lg" block loading={busy === "save"} disabled={busy !== null || checking || invalid} onClick={onSave}>
                루틴 저장
            </Button>
            <p className="text-body-sm text-ink-2">저장을 눌러야 서버에 남아요. 오늘 할 루틴으로 저장해요.</p>
        </div>
    )
}

function Unsure({ saved }: { saved: SaveAreaProps["saved"] }) {
    if (saved.loading) {
        return (
            <p role="status" className="text-body-sm text-ink">
                저장 응답을 받지 못했어요. 저장됐는지 목록에서 확인하고 있어요.
            </p>
        )
    }
    if (saved.error !== null) {
        return (
            <Notice tone="danger" title="저장됐는지 확인하지 못했어요">
                <p>두 번 저장되지 않도록 목록을 먼저 확인해야 해요. 만든 루틴은 그대로 있어요.</p>
                <Button className="mt-2" onClick={saved.reload}>
                    목록 다시 확인
                </Button>
            </Notice>
        )
    }
    return (
        <Notice tone="danger" title="저장되지 않은 것으로 보여요">
            저장한 루틴 목록에 이 루틴이 없어요. 만든 루틴은 그대로 있으니 다시 저장할 수 있어요.
        </Notice>
    )
}
