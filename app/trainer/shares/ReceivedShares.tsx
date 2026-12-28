"use client"

import { useEffect, useState } from "react"
import { coachingThreadHref } from "@/app/coaching/coachingLogic"
import { Button, ButtonLink, EmptyState, Notice, Section, Sheet, Skeleton, Surface } from "@/components/ui"
import ShareContentView from "./ShareContentView"
import { sharesApi, type ReceivedShare, type ReceivedShareDetail, type TrainerLink } from "./sharesApi"
import { dayText, instantDayText, isLiveShare, ITEM_LABEL, shareErrorStatus, shareErrorText } from "./shareText"

/** Trainer's read-only view. Mount with key={link.linkId} so one member's records never sit under another's name. */
export default function ReceivedShares({ link }: { link: TrainerLink }) {
    const { linkId, partnerAlias: alias } = link
    const [shares, setShares] = useState<ReceivedShare[] | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [openingId, setOpeningId] = useState<string | null>(null)
    const [detail, setDetail] = useState<ReceivedShareDetail | null>(null)

    useEffect(() => {
        let cancelled = false
        sharesApi
            .received(linkId)
            .then((found) => {
                if (cancelled) return
                setShares(found)
                setLoadError(null)
            })
            .catch((error) => {
                if (cancelled) return
                setShares(null)
                setDetail(null)
                setLoadError(shareErrorText(error))
            })
        return () => {
            cancelled = true
        }
    }, [linkId, attempt])

    // Only an open detail needs a live check. Re-read metadata without downloading the record again.
    useEffect(() => {
        if (!detail) return
        let cancelled = false
        let timer: number
        const expire = () => {
            setDetail(null)
            setShares((rows) => rows?.filter((item) => item.shareId !== detail.shareId) ?? null)
            setMessage("이 기록의 공유가 끝났어요.")
        }
        const verify = async () => {
            try {
                const current = await sharesApi.received(linkId)
                if (cancelled) return
                setShares(current)
                if (!current.some((item) => isLiveShare(item, detail.shareId))) expire()
                else timer = window.setTimeout(verify, 15_000)
            } catch (error) {
                if (cancelled) return
                setDetail(null)
                setShares(null)
                setLoadError(shareErrorText(error))
            }
        }
        const remaining = Date.parse(detail.expiresAt) - Date.now()
        const expiry = remaining <= 2_147_483_647 ? window.setTimeout(expire, remaining) : undefined
        timer = window.setTimeout(verify, 15_000)
        return () => {
            cancelled = true
            window.clearTimeout(timer)
            window.clearTimeout(expiry)
        }
    }, [detail, linkId])

    const open = async (shareId: string) => {
        setOpeningId(shareId)
        setMessage(null)
        try {
            const item = await sharesApi.receivedOne(linkId, shareId)
            if (isLiveShare(item, shareId)) setDetail(item)
            else {
                setShares((current) => current?.filter((share) => share.shareId !== shareId) ?? null)
                setMessage("이 기록의 공유가 끝났어요.")
            }
        } catch (error) {
            if (shareErrorStatus(error) === 404) {
                setShares((current) => current?.filter((share) => share.shareId !== shareId) ?? null)
                setMessage("이 기록의 공유가 끝났어요.")
            } else {
                setMessage(shareErrorText(error))
            }
        } finally {
            setOpeningId(null)
        }
    }

    if (loadError) {
        return (
            <Notice tone="danger" title="공유받은 기록을 확인하지 못했어요">
                <p>{loadError}</p>
                <Button className="mt-2" onClick={() => setAttempt((n) => n + 1)}>
                    다시 불러오기
                </Button>
            </Notice>
        )
    }
    if (!shares) return <Skeleton className="h-40 rounded-panel" />

    return (
        <Section title={`${alias} 회원이 공유한 기록`}>
            {message && <Notice>{message}</Notice>}
            {shares.length === 0 ? (
                <EmptyState title="공유받은 기록이 없어요" body="회원이 직접 고르고 승인한 기록만 여기에 보여요." />
            ) : (
                <ul className="flex flex-col gap-2">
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
                                        disabled={openingId !== null}
                                        loading={openingId === share.shareId}
                                        aria-label={`${title} 보기`}
                                        onClick={() => open(share.shareId)}
                                    >
                                        보기
                                    </Button>
                                </Surface>
                            </li>
                        )
                    })}
                </ul>
            )}
            <Sheet
                open={detail !== null}
                onClose={() => setDetail(null)}
                title={detail ? ITEM_LABEL[detail.itemType] : "기록"}
                description={`${alias} 회원이 공유했어요`}
            >
                {detail && <>
                    <ShareContentView content={detail.content} />
                    <ButtonLink className="mt-4" href={coachingThreadHref(linkId, detail.shareId)} prefetch={false}>코멘트 남기기</ButtonLink>
                </>}
            </Sheet>
        </Section>
    )
}
