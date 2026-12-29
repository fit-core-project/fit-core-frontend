"use client"

import { useState } from "react"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { RefreshButton, ResourceView } from "@/app/trainer/shared"
import type { ReceivedShareDetail } from "@/app/trainer/shares/sharesApi"
import ShareContentView from "@/app/trainer/shares/ShareContentView"
import {
    dayText,
    instantDayText,
    isLiveShare,
    ITEM_LABEL,
    shareErrorStatus,
    shareErrorText,
} from "@/app/trainer/shares/shareText"
import { Button, Section, Sheet, Surface } from "@/components/ui"
import type { PtApi } from "./api"
import { useServerState, useSingleFlight } from "./resource"

/**
 * What the member approved for this trainer. The list carries no content: every opening asks the server again, so a
 * share the member stopped can no longer be read. Mount with a key per link.
 */
export function ReceivedRecords({ api, linkId, partner }: { api: PtApi; linkId: string; partner: string }) {
    const list = useServerState(linkId, api.received)
    const { busy, run } = useSingleFlight()
    const [opening, setOpening] = useState<string | null>(null)
    const [detail, setDetail] = useState<ReceivedShareDetail | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const open = (shareId: string) =>
        run(async () => {
            setOutcome(null)
            setOpening(shareId)
            const ended = () => {
                setOutcome({ tone: "info", text: "이 기록의 공유가 끝났어요." })
                list.reload()
            }
            try {
                const found = await api.receivedOne(linkId, shareId)
                if (isLiveShare(found, shareId)) setDetail(found)
                else ended()
            } catch (cause) {
                if (shareErrorStatus(cause) === 404) ended()
                else setOutcome({ tone: "danger", text: shareErrorText(cause) })
            }
        })

    return (
        <Section title="공유받은 기록" action={<RefreshButton resource={list} label="공유받은 기록" />}>
            <OutcomeNotice outcome={outcome} />
            <ResourceView resource={list} errorTitle="공유받은 기록을 불러오지 못했어요">
                {(shares) =>
                    shares.length === 0 ? (
                        <Surface tone="sunken">
                            <p className="text-body-sm text-ink-2">
                                {partner}님이 직접 골라 승인한 운동·식단 기록만 여기에 보여요. 아직 없어요.
                            </p>
                        </Surface>
                    ) : (
                        <ul className="flex flex-col gap-3">
                            {shares.map((share) => {
                                const title = [ITEM_LABEL[share.itemType], dayText(share.date)].filter(Boolean).join(" · ")
                                return (
                                    <li key={share.shareId}>
                                        <Surface className="flex items-center gap-3">
                                            <span className="min-w-0 flex-1">
                                                <span className="block text-body font-bold text-ink">{title}</span>
                                                <span className="block text-caption text-ink-2 tabular-nums">
                                                    {instantDayText(share.expiresAt)}까지 볼 수 있어요
                                                </span>
                                            </span>
                                            <Button
                                                disabled={busy}
                                                loading={busy && opening === share.shareId}
                                                aria-label={`${title} 보기`}
                                                onClick={() => void open(share.shareId)}
                                            >
                                                보기
                                            </Button>
                                        </Surface>
                                    </li>
                                )
                            })}
                        </ul>
                    )
                }
            </ResourceView>
            <Sheet
                open={detail !== null}
                onClose={() => setDetail(null)}
                title={detail ? ITEM_LABEL[detail.itemType] : ""}
                description={`${partner}님이 공유했어요`}
            >
                {detail && <ShareContentView content={detail.content} />}
            </Sheet>
        </Section>
    )
}
