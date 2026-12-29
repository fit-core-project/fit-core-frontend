"use client"

import { requestedCareLink, careHref } from "@/lib/careNavigation"
import { useState, useSyncExternalStore } from "react"
import { ButtonLink, EmptyState, Notice, Section, ToggleChip } from "@/components/ui"
import type { TrainerLink } from "../contract"
import { memberLabels } from "../help/helpText"
import { MEMBERS_PATH } from "../members/membersModel"
import { RefreshButton, ResourceView } from "../shared"
import { useAccountResource } from "../useAccountResource"
import weightApi from "./weightApi"
import { linkIdOfHash } from "./weightModel"
import { WeightPanel } from "./WeightPanel"

function subscribeHash(onChange: () => void): () => void {
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
}

/** The trainer picks a member first. Until then nobody's weights are asked for. */
export function TrainerWeight({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const members = useAccountResource(accountId, weightApi.links, onForbidden)
    const catalog = useAccountResource(accountId, weightApi.exercises)
    const linked = linkIdOfHash(useSyncExternalStore(subscribeHash, () => window.location.hash, () => ""))
    const [picked, setPicked] = useState<string | null>(null)
    const [initial] = useState(requestedCareLink)
    // No link has both. A hash beside the query is left from an earlier member, and a weight must not go to that one.
    const linkId = picked ?? initial ?? linked

    return (
        <div className="page-stack">
            <Section title="회원 고르기" action={<RefreshButton resource={members} label="회원 목록" />}>
                <ResourceView resource={members} errorTitle="연결된 회원을 불러오지 못했어요">
                    {(rows) =>
                        rows.length === 0 ? (
                            <EmptyState
                                title="연결된 회원이 없어요"
                                body="회원 신청을 승인하면 여기에서 고를 수 있어요."
                                action={<ButtonLink href={MEMBERS_PATH}>회원 관리로 가기</ButtonLink>}
                            />
                        ) : (
                            <MemberChips rows={rows} linkId={linkId} onPick={setPicked} />
                        )
                    }
                </ResourceView>
            </Section>

            {members.data && members.data.length > 0 && (
                <PickedMember accountId={accountId} rows={members.data} linkId={linkId} catalog={catalog} />
            )}
        </div>
    )
}

/** Nicknames repeat, so the connection time is part of every name: a weight must not go to the wrong person. */
function MemberChips({ rows, linkId, onPick }: { rows: readonly TrainerLink[]; linkId: string | null; onPick: (linkId: string) => void }) {
    const labels = memberLabels(rows)
    return (
        <div role="group" aria-label="회원 고르기" className="flex flex-wrap gap-2">
            {rows.map((row) => (
                <ToggleChip key={row.linkId} pressed={row.linkId === linkId} className="min-w-0 text-left break-words" onClick={() => onPick(row.linkId)}>
                    {labels.get(row.linkId)}
                </ToggleChip>
            ))}
        </div>
    )
}

function PickedMember({
    accountId,
    rows,
    linkId,
    catalog,
}: {
    accountId: string
    rows: readonly TrainerLink[]
    linkId: string | null
    catalog: Parameters<typeof WeightPanel>[0]["catalog"]
}) {
    if (linkId === null) return <p className="text-body-sm text-ink-2">무게를 처방하거나 기록을 볼 회원을 고르세요.</p>
    const member = rows.find((row) => row.linkId === linkId)
    if (!member) return <Notice title="이 회원과의 연결이 끝났어요">다른 회원을 고르거나 회원 목록을 새로고침해 주세요.</Notice>
    return (
        <>
            <ButtonLink href={careHref(member.linkId)} variant="ghost">회원 기록으로 돌아가기</ButtonLink>
            <WeightPanel key={member.linkId} accountId={accountId} linkId={member.linkId} memberName={member.partnerAlias} catalog={catalog} />
        </>
    )
}
