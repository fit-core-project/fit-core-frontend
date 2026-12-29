"use client"

import { useMemo, useRef, useState } from "react"
import { ChevronRight } from "lucide-react"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { ENDED } from "@/components/persona/personaCopy"
import { useEnterPersona } from "@/components/persona/useEnterPersona"
import { usePersonaPage } from "@/components/persona/usePersonaPage"
import { Notice, Section } from "@/components/ui"
import { closePersonasFor } from "@/lib/persona/page"
import { PERSONA_LABEL, PERSONAS, type Persona } from "@/lib/persona/persona"
import { createSandboxControl, type OwnerLogin } from "../_lib/sandboxSession"
import { OwnerGate } from "./OwnerGate"
import { actionFailure, DONE, ResetSection, ResetSheet, SandboxStatus, type Action } from "./SandboxControls"

const OPENS: Record<Persona, string> = {
    TRAINER: "트레이너 화면부터 열어요",
    MEMBER_1: "회원 첫 화면부터 열어요",
    MEMBER_2: "회원 첫 화면부터 열어요",
}

/** /admin/sandbox: from here the owner uses the app itself as one of the test accounts. The role's own page is a page load away. */
export function RoleSwitch() {
    return <OwnerGate>{(owner) => <Roles key={owner.accountId} owner={owner} />}</OwnerGate>
}

function Roles({ owner }: { owner: OwnerLogin }) {
    const control = useMemo(() => createSandboxControl(owner), [owner])
    const state = useAccountResource(owner.accountId, control.status)
    const page = usePersonaPage()
    const ended = page.mode === "owner" ? page.ended : null
    const { opening, failure, enter } = useEnterPersona()
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [busy, setBusy] = useState<Action | null>(null)
    const [asking, setAsking] = useState(false)
    /** A second press can come before the next render. */
    const running = useRef(false)

    const run = async (action: Action) => {
        if (running.current || opening) return
        running.current = true
        setOutcome(null)
        setBusy(action)
        let result: Outcome
        try {
            const answer = await (action === "reset" ? closePersonasFor(control.reset) : control.prepare())
            result =
                answer === "busy"
                    ? { tone: "danger", text: "다른 탭의 역할 화면에서 보낸 요청을 처리하고 있어 초기화하지 않았어요. 끝난 뒤 다시 눌러 주세요." }
                    : { tone: "info", text: DONE[action] }
        } catch (cause) {
            result = { tone: "danger", text: actionFailure(cause) }
        }
        running.current = false
        setBusy(null)
        setAsking(false)
        setOutcome(result)
        state.reload()
    }

    const open = (persona: Persona) => {
        if (running.current) return
        setOutcome(null)
        void enter(persona)
    }

    return (
        <div className="page-stack">
            {asking && (
                <ResetSheet
                    busy={busy === "reset"}
                    otherTabs="다른 탭에 열린 역할 화면은 닫혀요. 그 화면에서 저장하지 않은 입력은 사라져요."
                    onConfirm={() => void run("reset")}
                    onClose={() => setAsking(false)}
                />
            )}
            <OutcomeNotice outcome={outcome} />
            {ended && ended !== "left" && !outcome && (
                <Notice tone="danger" title={ENDED[ended].title}>
                    {ENDED[ended].body}
                </Notice>
            )}
            {failure && (
                <Notice tone="danger" title="역할을 열지 못했어요">
                    {failure}
                </Notice>
            )}
            <SandboxStatus state={state} preparing={busy === "prepare"} onPrepare={() => void run("prepare")}>
                <Section title="열 역할">
                    <ul className="divide-y divide-hairline overflow-hidden rounded-panel border border-hairline bg-ground">
                        {PERSONAS.map((persona) => (
                            <li key={persona}>
                                <button
                                    type="button"
                                    disabled={busy !== null || opening !== null}
                                    aria-busy={opening === persona}
                                    onClick={() => open(persona)}
                                    className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface active:bg-hairline disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-body font-bold text-ink">{PERSONA_LABEL[persona]}</span>
                                        <span className="block text-body-sm text-ink-2">{opening === persona ? "여는 중이에요…" : OPENS[persona]}</span>
                                    </span>
                                    <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
                                </button>
                            </li>
                        ))}
                    </ul>
                    <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink-2">
                        <li>실제 앱 화면을 테스트 계정으로 그대로 써요. 저장한 내용은 테스트 계정에만 남아요.</li>
                        <li>처음 열거나 초기화한 뒤에는 새로 가입한 사람처럼 시작 설정부터 나와요.</li>
                        <li>AI를 쓰면 실제 공용 예산이 줄어요.</li>
                        <li>역할은 이 탭에서만 이어져요. 새 탭은 내 실제 계정으로 열려요.</li>
                        <li>화면 위의 검은 띠에서 역할을 바꾸거나 소유자로 돌아올 수 있어요.</li>
                    </ul>
                </Section>
                <ResetSection disabled={busy !== null || opening !== null} onAsk={() => setAsking(true)} />
            </SandboxStatus>
        </div>
    )
}
