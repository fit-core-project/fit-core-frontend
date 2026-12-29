"use client"

import { useMemo, useState } from "react"
import type { TrainerLink } from "@/app/trainer/contract"
import { formatKstDateTime } from "@/app/trainer/format"
import { RefreshButton, ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Section, Surface, ToggleChip } from "@/components/ui"
import { type Persona, personaRole } from "../_lib/sandboxContract"
import type { PersonaSession } from "../_lib/sandboxSession"
import { createPtApi } from "./api"
import { Lessons } from "./Lessons"
import { ReceivedRecords } from "./ReceivedRecords"
import { useRecordBook } from "./recordBook"
import { ShareRecords } from "./ShareRecords"

/** PT proposals, lesson count and record sharing of one sandbox persona. Everything goes through `session.call`. */
export default function PtExtension({ session, persona }: { session: PersonaSession; persona: Persona }) {
    // A request of the other role would be refused and close the persona, so a mismatch sends nothing.
    if (session.persona !== persona) return null
    return <Partners key={session.id} session={session} role={personaRole(persona)} />
}

/** Two partners can carry the same alias, and then only the day they connected tells them apart. */
export function labelOf(link: TrainerLink, links: readonly TrainerLink[]): string {
    const twins = links.filter(({ partnerAlias }) => partnerAlias === link.partnerAlias)
    return twins.length > 1 ? `${link.partnerAlias} · ${formatKstDateTime(link.createdAt)} 연결` : link.partnerAlias
}

function Partners({ session, role }: { session: PersonaSession; role: ReturnType<typeof personaRole> }) {
    const api = useMemo(() => createPtApi(session), [session])
    const links = useAccountResource(session.id, api.links)
    // Records belong to the member and not to one link, so another partner must not reset an uncertain save.
    const book = useRecordBook(api)
    const [picked, setPicked] = useState<string | null>(null)

    const trainer = role === "TRAINER"
    const partners = trainer ? "연결된 회원" : "연결된 트레이너"
    const { data } = links
    const link = data?.length === 1 ? data[0] : data?.find(({ linkId }) => linkId === picked)

    return (
        <div className="page-stack">
            <Section title={partners} action={<RefreshButton resource={links} label={partners} />}>
                <ResourceView resource={links} errorTitle="연결을 불러오지 못했어요">
                    {(items) =>
                        items.length === 0 ? (
                            <Surface tone="sunken">
                                <p className="text-body-sm text-ink-2">
                                    연결된 상대가 없어요. 회원으로 신청하고 트레이너로 승인한 뒤 새로고침해 주세요.
                                </p>
                            </Surface>
                        ) : (
                            <>
                                <div className="flex flex-wrap gap-2" role="group" aria-label={partners}>
                                    {items.map((item) => (
                                        <ToggleChip
                                            key={item.linkId}
                                            pressed={item.linkId === link?.linkId}
                                            onClick={() => setPicked(item.linkId)}
                                        >
                                            {labelOf(item, items)}
                                        </ToggleChip>
                                    ))}
                                </div>
                                {!link && <p className="text-body-sm text-ink-2">PT와 기록 공유를 확인할 상대를 골라 주세요.</p>}
                            </>
                        )
                    }
                </ResourceView>
            </Section>
            {link && (
                // Nothing of one partner may stay on screen, or be sent, under another one.
                <div key={link.linkId} className="flex min-w-0 flex-col gap-8">
                    <Lessons api={api} linkId={link.linkId} role={role} partner={link.partnerAlias} />
                    {trainer ? (
                        <ReceivedRecords api={api} linkId={link.linkId} partner={link.partnerAlias} />
                    ) : (
                        <ShareRecords api={api} linkId={link.linkId} partner={link.partnerAlias} book={book} />
                    )}
                </div>
            )}
        </div>
    )
}
