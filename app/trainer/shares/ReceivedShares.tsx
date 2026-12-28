"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { coachingThreadHref } from "@/app/coaching/coachingLogic"
import { Button, ButtonLink, EmptyState, Notice, Section, Sheet, Skeleton, Surface } from "@/components/ui"
import { utcInstant } from "../contract"
import ShareContentView from "./ShareContentView"
import { sharesApi, type ReceivedShare, type ReceivedShareDetail, type TrainerLink } from "./sharesApi"
import { dayText, instantDayText, isLiveShare, ITEM_LABEL, shareErrorStatus, shareErrorText } from "./shareText"

type Expiring = { expiresAt: string }

const CHECK_MS = 15_000
const ENDED = "이 기록의 공유가 끝났어요."

const endOf = (share: Expiring) => Date.parse(utcInstant(share.expiresAt, "expiresAt"))

/**
 * Whether what the server said about a share when asked at `askedAt` still holds. This clock only ends a share whose
 * end passed since then. One it had already called expired, but the server gave all the same, stays: the clock runs ahead.
 */
function stillLive(item: Pick<ReceivedShare, "shareId" | "expiresAt">, shareId: string, askedAt: number): boolean {
    const expiresAt = utcInstant(item.expiresAt, "expiresAt")
    return isLiveShare({ shareId: item.shareId, expiresAt }, shareId, endOf(item) > askedAt ? Date.now() : -Infinity)
}

/**
 * Calls back once, when the list last requested at `askedAt` has to be read again because a share in it expired.
 * Returns the cancel, for an effect. If the server still listed a share this clock already called expired, the clock
 * runs ahead: ask again after as long as the share was overdue, so the gap doubles and it never becomes polling.
 */
export function whenNextExpires(shares: readonly Expiring[], askedAt: number, onExpire: () => void): () => void {
    const next = Math.min(
        ...shares.map(endOf).map((end) => (end > askedAt ? end : askedAt + Math.max(1000, askedAt - end))),
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
        const left = next - Date.now()
        // Short steps: one browser timer cannot hold 30 days, and it may stand still while the device sleeps.
        if (left > 0) timer = setTimeout(wait, Math.min(left, 60_000))
        else onExpire()
    }
    if (next !== Infinity) wait()
    return () => clearTimeout(timer)
}

/** Trainer's read-only view. Mount with key={link.linkId} so one member's records never sit under another's name. */
export default function ReceivedShares({ link }: { link: TrainerLink }) {
    const { linkId, partnerAlias: alias } = link
    const [shares, setShares] = useState<ReceivedShare[] | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [openingId, setOpeningId] = useState<string | null>(null)
    const [detail, setDetail] = useState<ReceivedShareDetail | null>(null)
    const openRequest = useRef(0)
    const loading = useRef(false)
    /** When the list on screen was asked for, not a newer one still on its way. */
    const askedAt = useRef(0)

    /** Also forgets a detail still on its way: it may have been read before the share ended. */
    const dropDetail = useCallback(() => {
        openRequest.current += 1
        setOpeningId(null)
        setDetail(null)
    }, [])

    useEffect(() => {
        let cancelled = false
        const asked = Date.now()
        loading.current = true
        sharesApi
            .received(linkId)
            .then((found) => {
                if (cancelled) return
                loading.current = false
                askedAt.current = asked
                setShares(found)
                setLoadError(null)
            })
            .catch((error) => {
                if (cancelled) return
                loading.current = false
                setShares(null)
                dropDetail()
                setLoadError(shareErrorText(error))
            })
        return () => {
            cancelled = true
        }
    }, [linkId, attempt, dropDetail])

    // Only an open detail needs a live check. Re-read metadata without downloading the record again.
    useEffect(() => {
        if (!detail) return
        const timer = setInterval(() => {
            // A slow answer is waited for: replacing it every time could put off all of them.
            if (!loading.current) setAttempt((n) => n + 1)
        }, CHECK_MS)
        return () => clearInterval(timer)
    }, [detail])

    // Coming back to the tab asks again, so a share that ended meanwhile does not stay on screen.
    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState !== "visible") return
            dropDetail()
            setAttempt((n) => n + 1)
        }
        document.addEventListener("visibilitychange", refresh)
        return () => document.removeEventListener("visibilitychange", refresh)
    }, [dropDetail])

    // A share also ends by itself. What expired leaves the screen at that moment, then the server says what is left.
    useEffect(() => {
        if (!shares) return
        const asked = askedAt.current
        // Should the list and the open detail name different ends, the earlier one counts.
        const watched = detail ? [...shares, detail] : shares
        return whenNextExpires(watched, asked, () => {
            const ended = new Set(
                watched.filter((share) => !stillLive(share, share.shareId, asked)).map((share) => share.shareId),
            )
            if (ended.size > 0) setShares((current) => current?.filter((share) => !ended.has(share.shareId)) ?? null)
            if (detail && ended.has(detail.shareId)) {
                setDetail(null)
                setMessage(ENDED)
            }
            setAttempt((n) => n + 1)
        })
    }, [shares, detail])

    // The newest list decides, whichever answer came first. A detail whose share is no longer in it is forgotten while
    // rendering, so it is not shown now and no later list brings it back by itself.
    if (detail && shares && !shares.some((share) => share.shareId === detail.shareId)) {
        setDetail(null)
        setMessage(ENDED)
    }

    const open = async (shareId: string) => {
        const request = ++openRequest.current
        const asked = Date.now()
        const dropShare = () => {
            setShares((current) => current?.filter((share) => share.shareId !== shareId) ?? null)
            setMessage(ENDED)
            // The whole link may have ended, and a list already on its way may still name this share.
            setAttempt((n) => n + 1)
        }
        setOpeningId(shareId)
        setMessage(null)
        try {
            const found = await sharesApi.receivedOne(linkId, shareId)
            if (request !== openRequest.current) return
            if (stillLive(found, shareId, asked)) setDetail(found)
            else dropShare()
        } catch (error) {
            if (request !== openRequest.current) return
            if (shareErrorStatus(error) === 404) dropShare()
            else setMessage(shareErrorText(error))
        } finally {
            if (request === openRequest.current) setOpeningId(null)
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
