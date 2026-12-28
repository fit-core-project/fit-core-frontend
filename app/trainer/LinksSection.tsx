"use client"

import { Button, EmptyState, Section, Surface } from "@/components/ui"
import trainerApi from "./api"
import type { TrainerLink } from "./contract"
import { formatKstDate } from "./format"
import { ConfirmSheet, RefreshButton, ResourceView, useRevocation } from "./shared"
import type { AccountResource } from "./useAccountResource"

const COPY = {
    TRAINER: {
        title: "연결된 회원",
        empty: "아직 연결된 회원이 없어요",
        emptyBody: "회원이 초대 코드로 루틴을 저장하면 여기에 보여요.",
        note: "연결돼도 회원의 운동·식단 기록은 볼 수 없어요. 회원이 따로 공유해야 해요.",
    },
    MEMBER: {
        title: "연결된 트레이너",
        empty: "아직 연결된 트레이너가 없어요",
        emptyBody: "초대 코드로 루틴을 저장하면 연결돼요.",
        note: "연결만으로 내 운동·식단 기록이 공유되지는 않아요.",
    },
} as const

export function LinksSection({
    viewer,
    accountId,
    links,
    onForbidden,
}: {
    viewer: "TRAINER" | "MEMBER"
    accountId: string
    links: AccountResource<TrainerLink[]>
    onForbidden: () => void
}) {
    const copy = COPY[viewer]
    const revocation = useRevocation<TrainerLink>(
        (link) => trainerApi.revokeLink(accountId, link.linkId),
        (link) => {
            links.mutate((rows) => rows.filter((row) => row.linkId !== link.linkId))
            links.reload()
        },
        onForbidden,
    )

    return (
        <Section title={copy.title} action={<RefreshButton resource={links} label={copy.title} />}>
            <p className="text-body-sm text-ink-2">{copy.note}</p>
            <ResourceView resource={links} errorTitle="연결 목록을 불러오지 못했어요">
                {(rows) =>
                    rows.length === 0 ? (
                        <EmptyState title={copy.empty} body={copy.emptyBody} />
                    ) : (
                        <Surface>
                            <ul className="flex flex-col divide-y divide-hairline">
                                {rows.map((link) => (
                                    <li key={link.linkId} className="flex min-h-14 items-center gap-3 py-2 first:pt-0 last:pb-0">
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-body font-bold text-ink">{link.partnerAlias}</p>
                                            <p className="text-body-sm text-ink-2 tabular-nums">{formatKstDate(link.createdAt)} 연결</p>
                                        </div>
                                        <Button
                                            variant="danger-ghost"
                                            className="shrink-0"
                                            onClick={() => revocation.ask(link)}
                                            aria-label={`${link.partnerAlias} 연결 끊기`}
                                        >
                                            연결 끊기
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        </Surface>
                    )
                }
            </ResourceView>

            <ConfirmSheet
                open={revocation.target !== null}
                title="연결을 끊을까요?"
                description={revocation.target ? `${revocation.target.partnerAlias} 님과의 연결이 바로 끊겨요.` : ""}
                confirmLabel="연결 끊기"
                danger
                busy={revocation.busy}
                error={revocation.error}
                onConfirm={() => void revocation.confirm()}
                onClose={revocation.close}
            >
                <p className="mb-3 text-body-sm text-ink-2">이미 저장한 루틴은 그대로 남아요. 다시 연결하려면 새 초대 코드가 필요해요.</p>
            </ConfirmSheet>
        </Section>
    )
}
