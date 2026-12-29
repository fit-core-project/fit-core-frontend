"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { classifyTrainerError, trainerErrorMessage } from "@/app/trainer/errors"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Notice, Section, Skeleton, Surface, ToggleChip } from "@/components/ui"
import { PERSONA_LABEL, PERSONAS, type Persona } from "../_lib/sandboxContract"
import {
    createSandboxControl,
    openPersonaSession,
    sandboxCode,
    type CloseReason,
    type OwnerLogin,
    type PersonaSession,
} from "../_lib/sandboxSession"
import { PersonaScreen, type PersonaTab } from "./PersonaScreen"
import { useBannerPersona } from "./SandboxFrame"

const CLOSED: Record<CloseReason, { title: string; body: string }> = {
    account: { title: "로그인한 계정이 바뀌어 닫았어요", body: "새로고침하면 지금 계정으로 다시 확인해요." },
    unauthorized: { title: "로그인을 확인하지 못해 닫았어요", body: "로그인이 만료됐을 수 있어요. 테스트를 종료하고 다시 로그인해 주세요." },
    forbidden: { title: "서버가 요청을 거절해 닫았어요", body: "이 역할로는 할 수 없는 요청이에요. 역할을 다시 골라 주세요." },
    notReady: { title: "테스트 계정이 아직 없어 닫았어요", body: "테스트 계정을 준비한 뒤 다시 골라 주세요." },
    notSandboxed: {
        title: "테스트 역할이 적용됐는지 확인하지 못해 닫았어요",
        body: "실제 계정으로 요청이 가지 않도록 멈췄어요. 다시 골라도 닫히면 테스트를 종료해 주세요.",
    },
}

type Action = "prepare" | "reset"

const DONE: Record<Action, string> = {
    prepare: "테스트 계정을 준비했어요. 역할을 골라 주세요.",
    reset: "테스트 데이터를 처음 상태로 되돌렸어요. 역할을 다시 골라 주세요.",
}

function actionFailure(cause: unknown): string {
    const code = sandboxCode(cause)
    if (code === "SANDBOX_BUSY") return "다른 요청을 처리하고 있어 바뀐 내용이 없어요. 잠시 뒤 다시 눌러 주세요."
    if (code === "SANDBOX_NOT_READY") return "테스트 계정이 아직 없어요. 먼저 준비해 주세요."
    const kind = classifyTrainerError(cause)
    if (kind === "unavailable" || kind === "malformed") return "처리됐는지 확인하지 못했어요. 아래 상태를 확인한 뒤 다시 눌러 주세요."
    return trainerErrorMessage("load", kind)
}

/** Picks a persona and holds it in memory only. Leaving, switching, preparing and resetting all drop it first. */
export function SandboxHome({ owner }: { owner: OwnerLogin }) {
    const control = useMemo(() => createSandboxControl(owner), [owner])
    const state = useAccountResource(owner.accountId, control.status)
    const [session, setSession] = useState<PersonaSession | null>(null)
    /** The only thing that outlives a persona, so the two sides of a PT or a share can be tried in turn. */
    const [tab, setTab] = useState<PersonaTab>("pt")
    const [closed, setClosed] = useState<CloseReason | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [busy, setBusy] = useState<Action | null>(null)
    const [asking, setAsking] = useState(false)
    const running = useRef(false)
    /** Writes of a persona that have not settled. The ref decides, because a press can come before the next render. */
    const writes = useRef(0)
    const [writing, setWriting] = useState(false)
    const locked = () => running.current || writes.current > 0
    useBannerPersona(session?.persona ?? null)

    useEffect(() => () => session?.close(), [session])

    const enter = (persona: Persona) => {
        if (session?.persona === persona || locked()) return
        const next = openPersonaSession({
            owner,
            persona,
            onClosed: (reason) => {
                setSession((current) => (current === next ? null : current))
                setClosed(reason)
                if (reason === "notReady") state.reload()
            },
            onWrite: (change) => {
                writes.current += change
                setWriting(writes.current > 0)
            },
        })
        setClosed(null)
        setOutcome(null)
        setSession(next)
    }

    const run = async (action: Action) => {
        if (locked()) return
        running.current = true
        // Not left to the effect: once the reset is on its way, the persona must not start anything.
        session?.close()
        setSession(null)
        setClosed(null)
        setOutcome(null)
        setBusy(action)
        let result: Outcome
        try {
            await control[action]()
            result = { tone: "info", text: DONE[action] }
        } catch (cause) {
            result = { tone: "danger", text: actionFailure(cause) }
        }
        running.current = false
        setBusy(null)
        setAsking(false)
        setOutcome(result)
        state.reload()
    }

    /** Old answers open nothing: a failed or running check hides the roles. */
    const known = state.loading || state.error ? null : state.data

    return (
        <div className="page-stack">
            {asking && <ResetSheet busy={busy === "reset"} writing={writing} onConfirm={() => void run("reset")} onClose={() => setAsking(false)} />}
            <OutcomeNotice outcome={outcome} />
            {closed && (
                <Notice tone="danger" title={CLOSED[closed].title}>
                    {CLOSED[closed].body}
                </Notice>
            )}

            {state.loading && (
                <div aria-busy="true">
                    <span className="sr-only">테스트 환경을 확인하고 있어요</span>
                    <Skeleton className="h-28 w-full" />
                </div>
            )}
            {!state.loading && (state.error === "notFound" || state.error === "forbidden") && (
                <EmptyState
                    title="지금은 쓸 수 없는 기능이에요"
                    body="서버에서 역할 테스트를 열지 않았어요."
                    action={<Button onClick={state.reload}>다시 확인</Button>}
                />
            )}
            {!state.loading && state.error && state.error !== "notFound" && state.error !== "forbidden" && (
                <Notice tone="danger" title="테스트 환경을 확인하지 못했어요">
                    <p>{trainerErrorMessage("load", state.error)}</p>
                    <Button className="mt-3" onClick={state.reload}>
                        다시 확인
                    </Button>
                </Notice>
            )}

            {known && !known.ready && (
                <EmptyState
                    title="테스트 계정이 아직 없어요"
                    body="트레이너 1명과 회원 2명을 테스트용으로 만들어요. 실제 회원은 바뀌지 않아요."
                    action={
                        <Button variant="primary" loading={busy === "prepare"} onClick={() => void run("prepare")}>
                            테스트 계정 준비
                        </Button>
                    }
                />
            )}
            {known?.ready && (
                <>
                    <Section title="볼 역할">
                        <div role="group" aria-label="볼 역할" className="grid grid-cols-3 gap-2 sm:max-w-md">
                            {PERSONAS.map((persona) => (
                                <ToggleChip key={persona} pressed={session?.persona === persona} disabled={busy !== null || writing} onClick={() => enter(persona)}>
                                    {PERSONA_LABEL[persona]}
                                </ToggleChip>
                            ))}
                        </div>
                        <p role="status" className="text-body-sm text-ink-2">
                            {writing
                                ? "보낸 요청이 끝나면 역할을 바꾸거나 초기화할 수 있어요. 지금 테스트를 종료해도 이미 보낸 요청은 서버에서 계속 처리될 수 있어요."
                                : "역할을 바꾸면 화면에 있던 내용은 지워지고 서버에서 새로 불러와요."}
                        </p>
                    </Section>
                    {session && <PersonaScreen key={session.id} session={session} tab={tab} onTab={setTab} />}
                    <Section title="테스트 데이터">
                        <Surface className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-body-sm text-ink">테스트 계정 3개의 데이터를 지우고, 두 회원이 트레이너와 연결된 처음 상태로 되돌려요.</p>
                            <Button variant="danger-ghost" className="shrink-0" disabled={busy !== null || writing} onClick={() => setAsking(true)}>
                                테스트 데이터 초기화
                            </Button>
                        </Surface>
                    </Section>
                </>
            )}
        </div>
    )
}

/** Mounted per question, so a tick never carries over to the next one. */
function ResetSheet({ busy, writing, onConfirm, onClose }: { busy: boolean; writing: boolean; onConfirm: () => void; onClose: () => void }) {
    const [confirmed, setConfirmed] = useState(false)
    const [refused, setRefused] = useState(false)
    return (
        <ConfirmSheet
            open
            title="테스트 데이터를 초기화할까요?"
            description="트레이너, 회원 1, 회원 2의 테스트 데이터만 지워요."
            confirmLabel="초기화"
            danger
            busy={busy}
            error={
                writing
                    ? "보낸 요청을 아직 처리하고 있어요. 끝난 뒤 초기화를 눌러 주세요."
                    : refused && !confirmed
                      ? "확인한 뒤 선택해야 초기화할 수 있어요."
                      : null
            }
            onConfirm={() => (confirmed ? onConfirm() : setRefused(true))}
            onClose={() => !busy && onClose()}
        >
            <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                <li>기록, 연결, 공유, 동의처럼 테스트하며 만든 내용이 없어지고 되돌릴 수 없어요.</li>
                <li>실제 회원과 내 기록은 지우지 않아요.</li>
                <li>이미 쓴 AI 횟수와 예산은 돌아오지 않아요.</li>
                <li>다른 탭에서도 테스트하고 있다면 저장이나 삭제가 끝난 뒤에 초기화해 주세요.</li>
                <li>늦게 끝난 요청은 초기화한 뒤에도 저장될 수 있어요. 그런 내용이 남으면 한 번 더 초기화해 주세요.</li>
            </ul>
            <label className="my-3 flex min-h-11 items-center gap-3 text-body-sm font-medium text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-brand"
                    checked={confirmed}
                    disabled={busy}
                    onChange={(event) => setConfirmed(event.target.checked)}
                />
                테스트 데이터만 지우는 것을 확인했어요
            </label>
        </ConfirmSheet>
    )
}
