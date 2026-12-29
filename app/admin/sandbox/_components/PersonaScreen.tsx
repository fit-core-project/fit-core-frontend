"use client"

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { CalendarDays, Dumbbell, Users, Utensils } from "lucide-react"
import { ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { cx } from "@/components/ui"
import { PERSONA_LABEL, personaRole } from "../_lib/sandboxContract"
import type { PersonaSession } from "../_lib/sandboxSession"
import PtExtension from "../pt"
import SandboxRoutines from "../routines"
import SandboxWeight from "../weight"
import { AiSection } from "./AiSection"
import { MemberSections } from "./MemberSections"
import { TrainerSections } from "./TrainerSections"

const TABS = [
    { id: "pt", label: "PT", Icon: CalendarDays },
    { id: "routine", label: "루틴", Icon: Dumbbell },
    { id: "membership", label: "연결", Icon: Users },
    { id: "diet", label: "식단", Icon: Utensils },
] as const
export type PersonaTab = (typeof TABS)[number]["id"]

interface PersonaScreenProps {
    session: PersonaSession
    tab: PersonaTab
    onTab: (tab: PersonaTab) => void
}

/** Mounts a role only after the server answered as this persona. Mount with a key per session. */
export function PersonaScreen({ session, tab, onTab }: PersonaScreenProps) {
    const check = useAccountResource(session.id, session.confirm)
    return (
        <ResourceView resource={check} errorTitle="테스트 역할을 확인하지 못했어요">
            {() => <PersonaTabs session={session} tab={tab} onTab={onTab} />}
        </ResourceView>
    )
}

/**
 * A tab loads when it is first opened and then stays mounted: leaving it must not cancel a paid request, drop an unsaved
 * routine or lose a code that is shown only once.
 */
function PersonaTabs({ session, tab, onTab }: PersonaScreenProps) {
    const { persona } = session
    const id = useId()
    const top = useRef<HTMLDivElement>(null)
    const buttons = useRef<(HTMLButtonElement | null)[]>([])
    const [opened, setOpened] = useState<readonly PersonaTab[]>([tab])
    const [linkChanges, setLinkChanges] = useState(0)
    const [dietVisit, setDietVisit] = useState(0)

    const select = (next: PersonaTab) => {
        if (next === tab) return
        if (!opened.includes(next)) setOpened([...opened, next])
        if (next === "diet") setDietVisit(dietVisit + 1)
        // On a phone the bar is always in reach, so the tab may be changed far down in a long one.
        if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: "start" })
        onTab(next)
    }

    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        let next = -1
        if (event.key === "ArrowRight") next = (index + 1) % TABS.length
        else if (event.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length
        else if (event.key === "Home") next = 0
        else if (event.key === "End") next = TABS.length - 1
        if (next < 0) return
        event.preventDefault()
        buttons.current[next]?.focus()
        select(TABS[next].id)
    }

    const linksChanged = () => setLinkChanges((n) => n + 1)
    const panels: Record<PersonaTab, ReactNode> = {
        // Its partners are the links, so a change there starts it again.
        pt: <PtExtension key={linkChanges} session={session} persona={persona} />,
        routine: (
            <div className="page-stack">
                <SandboxRoutines session={session} persona={persona} />
                {/* Sharing needs a link, so a change there starts it again too. */}
                <SandboxWeight key={linkChanges} session={session} persona={persona} />
            </div>
        ),
        membership: (
            <div className="page-stack">
                {personaRole(persona) === "TRAINER" ? (
                    <TrainerSections session={session} onLinksChanged={linksChanged} />
                ) : (
                    <MemberSections session={session} onLinksChanged={linksChanged} />
                )}
            </div>
        ),
        diet: <AiSection session={session} visit={dietVisit} />,
    }

    return (
        <div ref={top} className="flex max-w-3xl min-w-0 scroll-mt-28 flex-col gap-5">
            {/* Docked at the bottom on a phone, where the thumb is. */}
            <div
                role="tablist"
                aria-label={`${PERSONA_LABEL[persona]} 화면`}
                className="sticky bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-20 order-last grid grid-cols-4 rounded-panel border border-hairline bg-surface p-1.5 sm:static sm:order-none"
            >
                {TABS.map(({ id: name, label, Icon }, index) => {
                    const selected = name === tab
                    return (
                        <button
                            key={name}
                            ref={(el) => {
                                buttons.current[index] = el
                            }}
                            type="button"
                            role="tab"
                            id={`${id}-tab-${name}`}
                            aria-selected={selected}
                            aria-controls={`${id}-panel-${name}`}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => select(name)}
                            onKeyDown={(event) => onKeyDown(event, index)}
                            className={cx(
                                "flex min-h-13 min-w-0 flex-col items-center justify-center gap-1 rounded-control px-1 py-2 text-caption transition-colors sm:flex-row sm:gap-2 sm:text-body",
                                selected ? "bg-brand font-bold text-white" : "font-medium text-ink-2 hover:bg-ground hover:text-ink",
                            )}
                        >
                            <Icon className="size-5" aria-hidden />
                            <span>{label}</span>
                        </button>
                    )
                })}
            </div>
            <div className="min-w-0">
                {TABS.map(({ id: name }) => (
                    <div
                        key={name}
                        role="tabpanel"
                        id={`${id}-panel-${name}`}
                        aria-labelledby={`${id}-tab-${name}`}
                        // Not `hidden`: a sheet that opens in it after a slow answer would block the page without being seen.
                        inert={name !== tab}
                        className={cx("relative min-w-0", name !== tab && "h-0 overflow-hidden")}
                    >
                        {opened.includes(name) && panels[name]}
                    </div>
                ))}
            </div>
        </div>
    )
}
