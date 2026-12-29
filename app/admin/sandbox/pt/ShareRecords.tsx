"use client"

import { useState } from "react"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton, ResourceView } from "@/app/trainer/shared"
import ApprovalForm from "@/app/trainer/shares/ApprovalForm"
import ConsentForm from "@/app/trainer/shares/ConsentForm"
import type { MemberShare, SharePreview } from "@/app/trainer/shares/sharesApi"
import ShareContentView from "@/app/trainer/shares/ShareContentView"
import {
    instantDayText,
    ITEM_LABEL,
    shareErrorCode,
    shareErrorStatus,
    shareErrorText,
} from "@/app/trainer/shares/shareText"
import { Button, Section, Sheet, Surface } from "@/components/ui"
import type { PtApi } from "./api"
import { OwnRecords } from "./OwnRecords"
import type { RecordRef } from "./parse"
import type { RecordBook } from "./recordBook"
import { isUnanswered, useServerState, useSingleFlight } from "./resource"
import { SensitiveConsent } from "./SensitiveConsent"

const done = (text: string): Outcome => ({ tone: "info", text })
const failed = (text: string): Outcome => ({ tone: "danger", text })

/**
 * Nothing is shared by default. It takes the sensitive-data consent, then the consent for this one trainer, and then
 * an approval of every single record as it will be seen. Mount with a key per link.
 */
export function ShareRecords({
    api,
    linkId,
    partner,
    book,
}: {
    api: PtApi
    linkId: string
    partner: string
    book: RecordBook
}) {
    // The two forms add the word themselves, and the sandbox trainer is called "샌드박스 트레이너".
    const formAlias = partner.replace(/\s*트레이너$/, "") || partner
    const sharing = useServerState(linkId, api.sharing)
    const { busy, run } = useSingleFlight()
    const [preview, setPreview] = useState<SharePreview | null>(null)
    const [withdrawing, setWithdrawing] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const refresh = () => {
        book.reload()
        sharing.reload()
    }

    /** What was said before is not about what starts now. */
    const forget = () => {
        setOutcome(null)
        book.clearOutcome()
    }

    /** Every outcome closes what was asked and reads the server again, so a retry starts from what holds now. */
    const change = (request: () => Promise<Outcome>) =>
        run(async () => {
            forget()
            const settled = await request()
            setPreview(null)
            setWithdrawing(false)
            setOutcome(settled)
            sharing.reload()
        })

    const agree = (noticeVersion: string) =>
        change(async () => {
            try {
                await api.grantSharing(linkId, noticeVersion)
                return done("동의했어요. 아직 공유된 기록은 없어요. 아래에서 하나씩 골라 주세요.")
            } catch (cause) {
                return failed(shareErrorText(cause))
            }
        })

    const approve = (approved: SharePreview) =>
        change(async () => {
            try {
                const { itemType, expiresAt } = await api.share(approved)
                return done(`${ITEM_LABEL[itemType]}을 공유했어요. ${partner}님이 ${instantDayText(expiresAt)}까지 볼 수 있어요.`)
            } catch (cause) {
                return failed(
                    isUnanswered(cause)
                        ? "응답을 확인하지 못했어요. 이미 공유됐을 수 있으니 공유 중인 기록을 먼저 확인해 주세요."
                        : shareErrorText(cause),
                )
            }
        })

    const stop = ({ shareId, itemType }: MemberShare) =>
        change(async () => {
            try {
                await api.stopShare(shareId)
                sharing.mutate((now) => ({ ...now, shares: now.shares.filter((share) => share.shareId !== shareId) }))
                return done(`${ITEM_LABEL[itemType]} 공유를 멈췄어요. 트레이너에게 더는 보이지 않아요.`)
            } catch (cause) {
                if (shareErrorStatus(cause) === 404) return done("이미 끝난 공유예요.")
                return failed("공유를 멈췄는지 확인하지 못했어요. 아직 트레이너에게 보일 수 있으니 아래 목록을 확인해 주세요.")
            }
        })

    const withdraw = () =>
        change(async () => {
            try {
                await api.withdrawSharing(linkId)
                sharing.mutate(({ consent }) => ({ consent: { ...consent, granted: false }, shares: [] }))
                return done("동의를 철회했어요. 공유하던 기록도 모두 끝났어요.")
            } catch (cause) {
                if (shareErrorStatus(cause) === 404) return done("이미 끝난 동의예요.")
                return failed("동의를 철회했는지 확인하지 못했어요. 공유 중인 기록이 아직 보일 수 있어요.")
            }
        })

    const pick = (record: RecordRef) =>
        run(async () => {
            forget()
            try {
                setPreview(await api.preview(linkId, record))
            } catch (cause) {
                if (shareErrorStatus(cause) === 404) {
                    setOutcome(failed("기록이나 연결을 찾지 못했어요. 목록을 다시 확인해 주세요."))
                    refresh()
                    return
                }
                setOutcome(failed(shareErrorText(cause)))
                // The server refused for a reason of its own, so the consent on screen may no longer hold.
                if (shareErrorCode(cause) !== null) sharing.reload()
            }
        })

    const locked = busy || sharing.loading || book.saving

    return (
        <Section
            title="기록 공유"
            action={<RefreshButton resource={{ loading: sharing.loading, reload: refresh }} label="기록 공유" />}
        >
            <OutcomeNotice outcome={outcome} />
            <ResourceView resource={sharing} errorTitle="공유 상태를 불러오지 못했어요">
                {({ consent, shares }) => {
                    if (!consent.sensitiveAllowed) {
                        return <SensitiveConsent api={api} linkId={linkId} onGranted={sharing.reload} />
                    }
                    if (!consent.granted) {
                        return (
                            <ConsentForm
                                key={consent.noticeVersion}
                                alias={formAlias}
                                consent={consent}
                                busy={locked}
                                onAgree={(version) => void agree(version)}
                            />
                        )
                    }
                    return (
                        <>
                            <Shared shares={shares} locked={locked} onStop={(share) => void stop(share)} />
                            <h3 className="mt-3 text-body font-bold text-ink">공유할 기록 고르기</h3>
                            <OwnRecords
                                api={api}
                                shared={new Set(shares.map(({ itemType, itemId }) => `${itemType}:${itemId}`))}
                                locked={locked}
                                onPick={(record) => void pick(record)}
                                book={book}
                                onSaving={forget}
                            />
                            <Button variant="danger-ghost" disabled={locked} onClick={() => setWithdrawing(true)}>
                                이 트레이너에 대한 제공 동의 철회
                            </Button>
                            <Sheet
                                open={preview !== null}
                                onClose={() => !busy && setPreview(null)}
                                title="공유 전 미리보기"
                                description={preview ? ITEM_LABEL[preview.itemType] : undefined}
                            >
                                {preview && (
                                    <ApprovalForm
                                        key={preview.previewHash}
                                        alias={formAlias}
                                        preview={preview}
                                        busy={busy}
                                        error={null}
                                        onApprove={() => void approve(preview)}
                                    />
                                )}
                            </Sheet>
                            <ConfirmSheet
                                open={withdrawing}
                                title="제공 동의를 철회할까요?"
                                description={`${partner} · 공유 중인 기록 ${shares.length}개`}
                                confirmLabel="동의 철회하기"
                                danger
                                busy={busy}
                                onConfirm={() => void withdraw()}
                                onClose={() => !busy && setWithdrawing(false)}
                            >
                                <p className="text-body-sm text-ink">
                                    공유 중인 기록이 모두 끝나요. 다시 동의해도 이전 공유는 돌아오지 않아요. 트레이너 연결은 그대로예요.
                                </p>
                            </ConfirmSheet>
                        </>
                    )
                }}
            </ResourceView>
        </Section>
    )
}

function Shared({
    shares,
    locked,
    onStop,
}: {
    shares: MemberShare[]
    locked: boolean
    onStop: (share: MemberShare) => void
}) {
    if (shares.length === 0) {
        return (
            <Surface tone="sunken">
                <p className="text-body-sm text-ink-2">지금 트레이너에게 보이는 기록이 없어요.</p>
            </Surface>
        )
    }
    return (
        <ul className="flex flex-col gap-3" aria-label="공유 중인 기록">
            {shares.map((share) => {
                const until = `${instantDayText(share.expiresAt)}까지`
                return (
                    <li key={share.shareId}>
                        <Surface className="flex flex-col gap-3">
                            <div className="flex items-center justify-between gap-3">
                                <p className="min-w-0">
                                    <span className="block text-body font-bold text-ink">{ITEM_LABEL[share.itemType]} 공유 중</span>
                                    <span className="block text-caption text-ink-2 tabular-nums">{until}</span>
                                </p>
                                <Button variant="danger-ghost" disabled={locked} onClick={() => onStop(share)}>
                                    공유 멈추기
                                </Button>
                            </div>
                            <ShareContentView content={share.content} />
                        </Surface>
                    </li>
                )
            })}
        </ul>
    )
}
