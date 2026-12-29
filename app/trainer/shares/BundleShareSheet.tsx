"use client"

import { useEffect, useRef, useState } from "react"
import { Button, Notice, Sheet, Skeleton } from "@/components/ui"
import { continueBundle, MAX_SHARES, openBundle, shareBundle, type Bundle, type BundleRequest, type BundleResult } from "./shareBundle"
import ShareContentView from "./ShareContentView"
import type { SharePreview } from "./sharesApi"
import { dayText, ITEM_LABEL, shareErrorText } from "./shareText"

type BundleShareSheetProps = {
    linkId: string
    alias: string
    request: BundleRequest
    /** `${itemType}:${itemId}` of everything already shared on this link. */
    shared: ReadonlySet<string>
    /** `stale`: something was sent or refused, so the list behind has to be read again. */
    onClose: (stale: boolean) => void
}

type Step =
    | { name: "loading"; done: number; total: number }
    | { name: "error"; text: string }
    | { name: "review"; bundle: Bundle }
    | { name: "sending"; done: number; total: number }
    | { name: "result"; result: BundleResult }

const nameOf = ({ itemType, content }: SharePreview) => content.food?.name ?? dayText(content.date) ?? ITEM_LABEL[itemType]

function byDay(previews: SharePreview[]): [string | null, SharePreview[]][] {
    const days = new Map<string | null, SharePreview[]>()
    for (const preview of previews) days.set(preview.content.date, [...(days.get(preview.content.date) ?? []), preview])
    return [...days]
}

function termOf(previews: SharePreview[]): string {
    const days = previews.map((preview) => preview.shareDays)
    const longest = Math.max(0, ...days)
    return days.every((value) => value === longest) ? `${longest}일` : `최대 ${longest}일`
}

/** Everything the trainer would see, then one yes for the records that are ticked. Mount one per request. */
export default function BundleShareSheet({ linkId, alias, request, shared, onClose }: BundleShareSheetProps) {
    const [step, setStep] = useState<Step>({ name: "loading", done: 0, total: 0 })
    const [attempt, setAttempt] = useState(0)
    const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
    const [agreed, setAgreed] = useState(false)
    // Two taps in one frame would both pass a state check, and each would share everything.
    const sending = useRef(false)
    const stale = useRef(false)
    const [sharedAtOpen] = useState(shared)

    useEffect(() => {
        let stopped = false
        openBundle(request, {
            linkId,
            shared: sharedAtOpen,
            onProgress: (done, total) => setStep({ name: "loading", done, total }),
            isStopped: () => stopped,
        })
            .then((bundle) => {
                if (stopped) return
                if (bundle.skipped > 0) stale.current = true
                setStep({ name: "review", bundle })
            })
            .catch((error) => {
                if (stopped) return
                // The other previews of the same moment may still report progress.
                stopped = true
                stale.current = true
                setStep({ name: "error", text: shareErrorText(error) })
            })
        return () => {
            stopped = true
        }
    }, [linkId, request, sharedAtOpen, attempt])

    const label = ITEM_LABEL[request.itemType]
    const chosen = step.name === "review" ? step.bundle.previews.filter((preview) => !excluded.has(preview.itemId)) : []

    const toggle = (itemId: string, on: boolean) => {
        // The yes is for exactly the records that were ticked when it was given.
        setAgreed(false)
        setExcluded((current) => {
            const next = new Set(current)
            if (on) next.delete(itemId)
            else next.add(itemId)
            return next
        })
    }

    const run = async (total: number, job: (onProgress: (done: number) => void) => Promise<BundleResult>, before: BundleResult | null) => {
        if (sending.current) return
        sending.current = true
        stale.current = true
        setStep({ name: "sending", done: 0, total })
        const result = await job((done) => setStep({ name: "sending", done, total }))
        sending.current = false
        setStep({
            name: "result",
            result: before ? { ...result, shared: [...before.shared, ...result.shared], failed: [...before.failed, ...result.failed] } : result,
        })
    }

    const close = () => {
        if (!sending.current) onClose(stale.current)
    }

    let footer = null
    if (step.name === "review" && step.bundle.previews.length > 0) {
        footer = (
            <div className="flex flex-col gap-2">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body-sm text-ink">
                    <input
                        type="checkbox"
                        className="size-5 shrink-0 accent-brand"
                        checked={agreed}
                        disabled={chosen.length === 0}
                        onChange={(event) => setAgreed(event.target.checked)}
                    />
                    고른 {label} {chosen.length}개를 {termOf(chosen)} 동안 공유하는 데 동의해요.
                </label>
                <Button
                    variant="primary"
                    size="lg"
                    block
                    disabled={!agreed || chosen.length === 0}
                    onClick={() => run(chosen.length, (onProgress) => shareBundle(chosen, true, onProgress), null)}
                >
                    {chosen.length}개 공유하기
                </Button>
            </div>
        )
    } else if (step.name === "result") {
        const { result } = step
        footer = (
            <div className="flex flex-col gap-2">
                {result.stop?.canContinue && (
                    <Button
                        variant="primary"
                        size="lg"
                        block
                        onClick={() => run(result.rest.length, (onProgress) => continueBundle(linkId, result.rest, true, onProgress), result)}
                    >
                        남은 {result.rest.length}개 이어서 공유하기
                    </Button>
                )}
                <Button size="lg" block onClick={close}>
                    확인
                </Button>
            </div>
        )
    }

    return (
        <Sheet open onClose={close} title="묶어서 미리보기" description={request.title} footer={footer}>
            {step.name === "loading" && (
                <div className="flex flex-col gap-3" aria-busy="true">
                    <p role="status" className="text-body-sm tabular-nums text-ink-2">
                        {step.total > 0 ? `${step.total}개 중 ${step.done}개를 불러왔어요` : "기록을 찾고 있어요"}
                    </p>
                    <Skeleton className="h-20" />
                    <Skeleton className="h-20" />
                </div>
            )}

            {step.name === "error" && (
                <Notice tone="danger" title="미리보기를 불러오지 못했어요">
                    <p>{step.text} 이번에 공유한 기록은 없어요.</p>
                    <Button
                        className="mt-3"
                        onClick={() => {
                            setStep({ name: "loading", done: 0, total: 0 })
                            setAttempt((n) => n + 1)
                        }}
                    >
                        다시 불러오기
                    </Button>
                </Notice>
            )}

            {step.name === "review" && <Review alias={alias} request={request} bundle={step.bundle} excluded={excluded} onToggle={toggle} />}

            {step.name === "sending" && (
                <p role="status" aria-busy="true" className="py-6 text-center text-body tabular-nums text-ink">
                    {step.total}개 중 {step.done}개를 공유했어요. 끝날 때까지 화면을 닫지 마세요.
                </p>
            )}

            {step.name === "result" && <Result label={label} result={step.result} />}
        </Sheet>
    )
}

type ReviewProps = {
    alias: string
    request: BundleRequest
    bundle: Bundle
    excluded: ReadonlySet<string>
    onToggle: (itemId: string, on: boolean) => void
}

function Review({ alias, request, bundle, excluded, onToggle }: ReviewProps) {
    if (bundle.previews.length === 0) {
        return (
            <p className="py-4 text-body-sm text-ink-2">
                {bundle.leftOut > 0
                    ? `이 트레이너와 공유 중인 항목이 ${MAX_SHARES}개예요. 일부를 멈춘 뒤 다시 시도하세요.`
                    : bundle.skipped > 0
                      ? "그 사이에 기록이 지워졌거나 연결이 끝났어요. 창을 닫고 확인해 주세요."
                      : "새로 공유할 기록이 없어요. 모두 공유 중이거나 이 기간에 기록이 없어요."}
            </p>
        )
    }
    return (
        <div className="flex flex-col gap-5">
            <p className="text-body-sm text-ink-2">
                {alias} 트레이너에게 아래 내용이 그대로 보여요. {request.itemType === "DIET" && "음식 이름도 내가 적은 그대로예요. "}
                보여주고 싶지 않은 기록은 체크를 풀어 주세요.
            </p>
            {bundle.leftOut > 0 && (
                <Notice>
                    한 트레이너와 {MAX_SHARES}개까지 공유할 수 있어서 {bundle.leftOut}개는 빠졌어요.
                </Notice>
            )}
            {bundle.skipped > 0 && <Notice>그 사이에 바뀌었거나 지워진 기록 {bundle.skipped}개는 빠졌어요.</Notice>}
            {byDay(bundle.previews).map(([day, list]) => (
                <section key={day ?? "none"} aria-label={dayText(day) ?? "날짜 없음"}>
                    <h3 className="mb-2 text-body-sm font-bold text-ink">{dayText(day) ?? "날짜 없음"}</h3>
                    <ul className="flex flex-col gap-2">
                        {list.map((preview) => (
                            <li key={preview.itemId}>
                                <label className="flex cursor-pointer items-start gap-3">
                                    <input
                                        type="checkbox"
                                        className="mt-3 size-5 shrink-0 accent-brand"
                                        aria-label={`${nameOf(preview)} 공유에 넣기`}
                                        checked={!excluded.has(preview.itemId)}
                                        onChange={(event) => onToggle(preview.itemId, event.target.checked)}
                                    />
                                    <span className="block min-w-0 flex-1">
                                        <ShareContentView content={{ ...preview.content, date: null }} />
                                    </span>
                                </label>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    )
}

function Result({ label, result }: { label: string; result: BundleResult }) {
    return (
        <div className="flex flex-col gap-4">
            <p role="status" className="text-title-sm font-bold text-ink">
                {result.shared.length > 0 ? `${label} ${result.shared.length}개를 공유했어요` : "공유한 기록이 없어요"}
            </p>
            {result.stop && (
                <Notice tone="danger" title={`${result.rest.length}개는 공유를 끝내지 못했어요`}>
                    <p>{result.stop.text}</p>
                    {result.stop.canContinue && <p className="mt-1">이어서 하면 이미 공유된 기록인지 먼저 확인하고, 빠진 것만 보내요.</p>}
                </Notice>
            )}
            {result.failed.length > 0 && (
                <Notice tone="danger" title={`${result.failed.length}개는 공유하지 못했어요`}>
                    <ul className="mt-1 flex flex-col gap-1">
                        {result.failed.map(({ preview, text }) => (
                            <li key={preview.itemId}>
                                {nameOf(preview)}: {text}
                            </li>
                        ))}
                    </ul>
                </Notice>
            )}
        </div>
    )
}
