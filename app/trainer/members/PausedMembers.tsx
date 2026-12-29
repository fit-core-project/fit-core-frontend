"use client"

import { Button, EmptyState } from "@/components/ui"
import { formatKstDate } from "../format"
import { searchable } from "./membersModel"
import type { Relationship } from "./relationshipsApi"
import { RosterList, RosterSearch } from "./RosterParts"

/** Paused members. The member list no longer knows their link, so these come from the relationship list. */
export function PausedMembers({
    relationships,
    query,
    onQuery,
    busy,
    onEnd,
}: {
    relationships: readonly Relationship[]
    query: string
    onQuery: (query: string) => void
    busy: boolean
    onEnd: (relationship: Relationship) => void
}) {
    const paused = relationships.filter(({ status, partnerAlias }) => status === "PAUSED" && searchable(partnerAlias).includes(searchable(query)))
    return (
        <>
            <RosterSearch value={query} onChange={onQuery} />
            <p className="text-body-sm text-ink-2">정원에 들지 않아요. 다시 활성으로 바꾸는 건 회원만 할 수 있고, 그때 남은 자리가 있어야 해요.</p>
            {paused.length === 0 ? (
                <EmptyState title="비활성 회원이 없어요" />
            ) : (
                <RosterList aria-label="비활성 목록">
                    {paused.map((relationship) => {
                        const { linkId, partnerAlias, startedAt, pausedAt, actions } = relationship
                        const since = pausedAt === null ? `${formatKstDate(startedAt)} 연결` : `${formatKstDate(pausedAt)}부터 비활성`
                        return (
                            <li key={linkId} className="flex flex-wrap items-center gap-3 py-3.5">
                                <div className="min-w-0 flex-1 basis-40">
                                    <p className="text-body font-bold break-words text-ink">{partnerAlias}</p>
                                    <p className="mt-0.5 text-body-sm text-ink-2 tabular-nums">{since}</p>
                                </div>
                                {actions.includes("END") && (
                                    <Button variant="danger-ghost" disabled={busy} aria-label={`${partnerAlias}, ${since}, 연결 끊기`} onClick={() => onEnd(relationship)}>
                                        연결 끊기
                                    </Button>
                                )}
                            </li>
                        )
                    })}
                </RosterList>
            )}
        </>
    )
}
