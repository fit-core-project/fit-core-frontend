"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Notice, Section, ToggleChip } from "@/components/ui"
import { PERSONA_LABEL, PERSONAS, type Persona } from "../_lib/sandboxContract"
import { createSandboxControl, openPersonaSession, type CloseReason, type OwnerLogin, type PersonaSession } from "../_lib/sandboxSession"
import { PersonaScreen, type PersonaTab } from "./PersonaScreen"
import { actionFailure, DONE, ResetSection, ResetSheet, SandboxStatus, type Action } from "./SandboxControls"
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

/** Retired, see SandboxGate. Picks a persona and holds it in memory only. Leaving, switching, preparing and resetting all drop it first. */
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

    return (
        <div className="page-stack">
            {asking && <ResetSheet busy={busy === "reset"} writing={writing} onConfirm={() => void run("reset")} onClose={() => setAsking(false)} />}
            <OutcomeNotice outcome={outcome} />
            {closed && (
                <Notice tone="danger" title={CLOSED[closed].title}>
                    {CLOSED[closed].body}
                </Notice>
            )}

            <SandboxStatus state={state} preparing={busy === "prepare"} onPrepare={() => void run("prepare")}>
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
                <ResetSection disabled={busy !== null || writing} onAsk={() => setAsking(true)} />
            </SandboxStatus>
        </div>
    )
}
