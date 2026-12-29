"use client"

import { useMemo, useState } from "react"
import { Button, Section, Surface } from "@/components/ui"
import { type Persona, personaRole } from "../_lib/sandboxContract"
import type { PersonaSession } from "../_lib/sandboxSession"
import { createWeightApi } from "./api"
import { MemberWeight } from "./MemberWeight"
import { TrainerWeight } from "./TrainerWeight"

const COPY = {
    MEMBER: {
        title: "중량 추천",
        body: "운동을 골라 추천 중량을 받고, 쓸지 직접 정해요. 트레이너에게 보일지도 여기서 골라요.",
        open: "중량 추천 열기",
    },
    TRAINER: {
        title: "회원 중량 관리",
        body: "회원이 공유한 추천 결과를 보고 운동별 중량 제한을 정해요.",
        open: "회원 중량 관리 열기",
    },
} as const

/** Weight recommendations of one sandbox persona. Nothing is asked for until it is opened. Mount with a key per session. */
export default function SandboxWeight({ session, persona }: { session: PersonaSession; persona: Persona }) {
    const api = useMemo(() => createWeightApi(session), [session])
    const [open, setOpen] = useState(false)
    // A request of the other role would be refused and close the persona, so a mismatch sends nothing.
    if (session.persona !== persona) return null
    const role = personaRole(persona)
    const copy = COPY[role]
    return (
        <Section title={copy.title}>
            {open ? (
                <div className="flex min-w-0 flex-col gap-8">
                    {role === "TRAINER" ? <TrainerWeight api={api} id={session.id} /> : <MemberWeight api={api} id={session.id} />}
                </div>
            ) : (
                <Surface className="flex flex-col gap-3">
                    <p className="text-body-sm text-ink">{copy.body}</p>
                    <Button block onClick={() => setOpen(true)}>
                        {copy.open}
                    </Button>
                </Surface>
            )}
        </Section>
    )
}
