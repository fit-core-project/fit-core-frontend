"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { coachingThreadHref } from "@/app/coaching/coachingLogic"
import { Button, ButtonLink, Notice, Section, Sheet, Skeleton, Surface } from "@/components/ui"
import ApprovalForm from "./ApprovalForm"
import BundleShareSheet from "./BundleShareSheet"
import ConsentForm from "./ConsentForm"
import { whenNextExpires } from "./ReceivedShares"
import RecordPicker from "./RecordPicker"
import ShareContentView from "./ShareContentView"
import {
    sharesApi,
    type MemberShare,
    type ShareConsent,
    type ShareItemType,
    type SharePreview,
    type TrainerLink,
} from "./sharesApi"
import type { BundleRequest } from "./shareBundle"
import { dayText, instantDayText, ITEM_LABEL, needsConsentReload, shareErrorStatus, shareErrorText } from "./shareText"

type MemberSharesProps = {
    link: TrainerLink
    /** A choice for the coach assistant is being saved. It must not reach the server after a withdrawal and outlive it. */
    assistantBusy?: boolean
    /** Ending this consent or the connection also ends the coach assistant's options, so they have to be read again. */
    onAssistantStale?: () => void
}

/** A week of meals can be 30 rows, and the picker below them must stay within reach. */
const SHARES_SHOWN = 10

/** Mount with key={link.linkId}: nothing from one trainer's screen may carry over to another. */
export default function MemberShares({ link, assistantBusy = false, onAssistantStale }: MemberSharesProps) {
    const { linkId, partnerAlias: alias } = link
    const [consent, setConsent] = useState<ShareConsent | null>(null)
    const [shares, setShares] = useState<MemberShare[]>([])
    const [attempt, setAttempt] = useState(0)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [pendingId, setPendingId] = useState<string | null>(null)
    const [preview, setPreview] = useState<SharePreview | null>(null)
    const [previewError, setPreviewError] = useState<string | null>(null)
    const [confirmWithdraw, setConfirmWithdraw] = useState(false)
    const [bundle, setBundle] = useState<BundleRequest | null>(null)
    const [showAll, setShowAll] = useState(false)
    const loading = useRef(false)
    /** An approval went unanswered: the item may be shared although the list does not have it. */
    const unanswered = useRef(false)
    const previewRequest = useRef(0)
    const askedAt = useRef(0)
    /** What the last load said. null: nothing yet, or its end has been dealt with. */
    const wasGranted = useRef<boolean | null>(null)

    /** Also forgets a preview still on its way, so it cannot ask for approval after the consent ended. */
    const dropPreview = useCallback(() => {
        previewRequest.current += 1
        setPendingId(null)
        setPreview(null)
    }, [])

    useEffect(() => {
        let cancelled = false
        loading.current = true
        unanswered.current = false
        askedAt.current = Date.now()
        Promise.all([sharesApi.consent(linkId), sharesApi.mine(linkId)])
            .then(([state, mine]) => {
                if (cancelled) return
                loading.current = false
                setConsent(state)
                setShares(mine)
                setLoadError(null)
                if (!state.granted) dropPreview()
                // Withdrawn somewhere else in the meantime.
                if (wasGranted.current && !state.granted) onAssistantStale?.()
                wasGranted.current = state.granted
            })
            .catch((error) => {
                if (cancelled) return
                loading.current = false
                // Never keep showing shares whose state is unknown.
                setConsent(null)
                setShares([])
                dropPreview()
                setLoadError(shareErrorText(error))
                // The connection has ended since the last load.
                if (wasGranted.current !== null && shareErrorStatus(error) === 404) {
                    wasGranted.current = null
                    onAssistantStale?.()
                }
            })
        return () => {
            cancelled = true
        }
    }, [linkId, attempt, dropPreview, onAssistantStale])

    // An expired share is no longer visible to the trainer. Only the server's answer takes it off this list.
    // It waits for an open approval: a load now could miss an unanswered one, or take the sheet away by failing.
    const approving = preview !== null || bundle !== null
    useEffect(() => {
        if (approving) return
        return whenNextExpires(shares, askedAt.current, () => setAttempt((n) => n + 1))
    }, [shares, approving])

    const reload = () => setAttempt((n) => n + 1)
    /** After a change: a load already on its way may have been read before it and would undo it on screen. */
    const replaceOlderLoad = () => {
        if (loading.current || unanswered.current) reload()
    }
    const closePreview = () => {
        if (busy) return
        setPreview(null)
        if (unanswered.current) reload()
    }
    const shared = useMemo(() => new Set(shares.map((share) => `${share.itemType}:${share.itemId}`)), [shares])

    const agree = async (noticeVersion: string) => {
        setBusy(true)
        setMessage(null)
        try {
            setConsent(await sharesApi.grant(linkId, noticeVersion, true))
            // The list was read before this consent, and another device may have shared items since.
            reload()
        } catch (error) {
            setMessage(shareErrorText(error))
            if (needsConsentReload(error)) reload()
        } finally {
            setBusy(false)
        }
    }

    const openPreview = async (itemType: ShareItemType, itemId: string) => {
        const request = ++previewRequest.current
        setPendingId(itemId)
        setMessage(null)
        setPreviewError(null)
        try {
            const found = await sharesApi.preview(linkId, itemType, itemId)
            if (request === previewRequest.current) setPreview(found)
        } catch (error) {
            if (request !== previewRequest.current) return
            setMessage(shareErrorText(error))
            if (needsConsentReload(error) || shareErrorStatus(error) === 404) reload()
        } finally {
            if (request === previewRequest.current) setPendingId(null)
        }
    }

    const openBundle = (request: BundleRequest) => {
        // A single preview still on its way would open on top of it.
        dropPreview()
        setMessage(null)
        setBundle(request)
    }
    const closeBundle = (stale: boolean) => {
        setBundle(null)
        if (stale) reload()
    }

    const approve = async () => {
        if (!preview || busy) return
        setBusy(true)
        setPreviewError(null)
        try {
            const created = await sharesApi.share(preview, true)
            setShares((current) => [created, ...current.filter((share) => share.shareId !== created.shareId)])
            setPreview(null)
            replaceOlderLoad()
        } catch (error) {
            if (needsConsentReload(error)) {
                setPreview(null)
                setMessage(shareErrorText(error))
                reload()
            } else {
                setPreviewError(shareErrorText(error))
                const status = shareErrorStatus(error)
                if (status === 404) reload()
                // Keep the sheet for another try. The list is read again when it closes or the retry succeeds.
                else if (status === null || status >= 500) unanswered.current = true
            }
        } finally {
            setBusy(false)
        }
    }

    const revoke = async (shareId: string) => {
        setBusy(true)
        setMessage(null)
        try {
            await sharesApi.revoke(shareId)
            setShares((current) => current.filter((share) => share.shareId !== shareId))
            replaceOlderLoad()
        } catch (error) {
            // 404: it had already ended. Anything else means it may still be visible, so say so and keep it listed.
            if (shareErrorStatus(error) === 404) reload()
            else setMessage(`공유를 멈추지 못했어요. 아직 트레이너에게 보일 수 있어요. ${shareErrorText(error)}`)
        } finally {
            setBusy(false)
        }
    }

    const withdraw = async () => {
        dropPreview()
        setBusy(true)
        setMessage(null)
        try {
            await sharesApi.withdraw(linkId)
            wasGranted.current = null
            setShares([])
            reload()
        } catch (error) {
            if (shareErrorStatus(error) === 404) {
                wasGranted.current = null
                reload()
            } else {
                setMessage(`동의를 철회하지 못했어요. 공유 중인 기록과 코치 AI 비서 항목이 아직 보일 수 있어요. ${shareErrorText(error)}`)
            }
        } finally {
            // It ends the coach assistant's options too. Without an answer it may have, so only the server can tell.
            onAssistantStale?.()
            setConfirmWithdraw(false)
            setBusy(false)
        }
    }

    if (loadError) {
        return (
            <Notice tone="danger" title="공유 상태를 확인하지 못했어요">
                <p>{loadError}</p>
                <Button className="mt-2" onClick={reload}>
                    다시 불러오기
                </Button>
            </Notice>
        )
    }
    if (!consent) return <Skeleton className="h-40 rounded-panel" />

    return (
        <div className="flex flex-col gap-6">
            {message && <Notice tone="danger">{message}</Notice>}

            {!consent.granted ? (
                <ConsentForm
                    key={consent.noticeVersion}
                    alias={alias}
                    consent={consent}
                    busy={busy}
                    onAgree={agree}
                />
            ) : (
                <>
                    <Section
                        title="공유 중인 기록"
                        action={<span className="text-body-sm text-ink-2 tabular-nums">{shares.length}개</span>}
                    >
                        {shares.length === 0 ? (
                            <Surface tone="sunken">
                                <p className="text-body-sm text-ink-2">
                                    {alias} 트레이너와 공유 중인 루틴, 운동, 식단 기록이 없어요. 아래에서 골라 공유할 수 있어요. 식단은 하루나 일주일 치를 묶어 한
                                    번에 확인할 수 있어요.
                                </p>
                            </Surface>
                        ) : (
                            <ul className="flex flex-col gap-3">
                                {(showAll ? shares : shares.slice(0, SHARES_SHOWN)).map((share) => (
                                    <li key={share.shareId}>
                                        <Surface className="flex flex-col gap-3">
                                            <div className="flex items-center justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-body font-bold text-ink">{ITEM_LABEL[share.itemType]}</p>
                                                    <p className="break-words text-body-sm text-ink-2 tabular-nums">
                                                        {[dayText(share.content.date), share.content.food?.name].filter(Boolean).join(" · ")}
                                                    </p>
                                                    <p className="text-caption text-ink-2 tabular-nums">
                                                        {instantDayText(share.expiresAt)}까지
                                                    </p>
                                                </div>
                                                <Button variant="danger-ghost" disabled={busy} onClick={() => revoke(share.shareId)}>
                                                    공유 멈추기
                                                </Button>
                                            </div>
                                            <details>
                                                <summary className="min-h-11 cursor-pointer py-2.5 text-body-sm font-medium text-ink">
                                                    보이는 내용
                                                </summary>
                                                <ShareContentView content={share.content} />
                                                <ButtonLink href={coachingThreadHref(linkId, share.shareId)}>코멘트 보기</ButtonLink>
                                            </details>
                                        </Surface>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {!showAll && shares.length > SHARES_SHOWN && (
                            <Button block onClick={() => setShowAll(true)}>
                                공유 중인 기록 {shares.length}개 모두 보기
                            </Button>
                        )}
                        <p className="text-caption text-ink-2">
                            기록을 고치거나 지우면 그 항목의 공유가 끝나 목록에서 빠져요. 다시 보여주려면 새로 승인하세요.
                        </p>
                        <p className="text-caption text-ink-2">
                            이 기록 공유에는 몸 측정값이 들어가지 않아요. 최근 90일 몸 변화 요약은 아래 코치 AI 비서 항목을 따로 켰을 때만 보여요.
                        </p>
                    </Section>

                    <Section title="기록 고르기">
                        <RecordPicker shared={shared} pendingId={pendingId} onPick={openPreview} onPickBundle={openBundle} />
                    </Section>

                    <div className="flex flex-col gap-1">
                        <Button variant="danger-ghost" disabled={busy || assistantBusy} onClick={() => setConfirmWithdraw(true)}>
                            이 트레이너에 대한 동의 전체 철회
                        </Button>
                        <p className="text-caption text-ink-2">
                            기록 공유와 코치 AI 비서 항목이 한 번에 끝나요. 코치 AI 비서 항목만 끄려면 아래에서 따로 끌 수 있어요.
                        </p>
                    </div>
                </>
            )}

            <Sheet
                open={preview !== null}
                onClose={closePreview}
                title="공유 전 미리보기"
                description={preview ? ITEM_LABEL[preview.itemType] : undefined}
            >
                {preview && (
                    <ApprovalForm
                        key={preview.previewHash}
                        alias={alias}
                        preview={preview}
                        busy={busy}
                        error={previewError}
                        onApprove={approve}
                    />
                )}
            </Sheet>

            {bundle && <BundleShareSheet linkId={linkId} alias={alias} request={bundle} shared={shared} onClose={closeBundle} />}

            <Sheet
                open={confirmWithdraw}
                onClose={() => !busy && setConfirmWithdraw(false)}
                title="동의를 모두 철회할까요?"
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button disabled={busy} onClick={() => setConfirmWithdraw(false)}>
                            취소
                        </Button>
                        <Button variant="danger" loading={busy} onClick={withdraw}>
                            모두 철회하기
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2">
                    {alias} 트레이너와 공유 중인 기록 {shares.length}개가 모두 끝나요. 코치 AI 비서에 켜 둔 몸 변화나 영양 목표가 있으면 함께 꺼져요.
                    다시 동의해도 이전 공유는 돌아오지 않고, 코치 AI 비서 항목도 새로 켜야 해요. 트레이너 연결은 그대로예요.
                </p>
            </Sheet>
        </div>
    )
}
