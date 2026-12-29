"use client"

import { useId, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Button, cx, Notice, Skeleton, Tag, ToggleChip } from "@/components/ui"
import { withLoadUnit } from "@/utils/loadUnit"
import { CONFIDENCE_LABEL } from "@/utils/weightRecommendation"
import { formatWeight, type WeightUnit } from "@/utils/workoutSets"
import type { useWeightRecommendation } from "./useWeightRecommendation"
import { isSameLoad, type PainStop, type WeightHint } from "./weightSession"
import { WeightDetails } from "./WeightDetails"

const PAIN_TITLE: Record<PainStop, string> = {
    set: "통증이 느껴지면 바로 멈추세요",
    condition: "오늘 통증이 있다고 답했어요",
    profile: "통증 부위로 등록한 곳을 쓰는 운동이에요",
}

const REASONS = ["무거워 보여요", "가벼워 보여요", "맞는 장비가 없어요"]

const LINK_BUTTON = "inline-flex min-h-11 items-center gap-1 text-body-sm font-medium text-ink underline-offset-2 hover:underline"

type WeightCardProps = {
    weights: ReturnType<typeof useWeightRecommendation>
    unit: WeightUnit
    /** Condition answers are in use for this workout. */
    conditionOn: boolean
    onCondition: () => void
    /** Opens the question whether to end the workout. */
    onEnd: () => void
}

/** The suggested load for the set at hand. It never changes a load by itself, and the set can always be done without it. */
export function WeightCard({ weights, ...rest }: WeightCardProps) {
    const ref = useRef<HTMLDivElement>(null)
    // The pressed button is replaced by the result. Without this, keyboard focus would fall back to the top of the page.
    const keepFocus = (run: () => void) => {
        run()
        ref.current?.focus({ preventScroll: true })
    }
    if (weights.view.kind === "none") return null
    return (
        <div ref={ref} tabIndex={-1} className="outline-none">
            <CardBody
                {...rest}
                weights={{
                    ...weights,
                    accept: () => keepFocus(weights.accept),
                    reject: () => keepFocus(weights.reject),
                    undo: () => keepFocus(weights.undo),
                    retry: () => keepFocus(weights.retry),
                    clearPain: () => keepFocus(weights.clearPain),
                }}
            />
        </div>
    )
}

function CardBody({ weights, unit, conditionOn, onCondition, onEnd }: WeightCardProps) {
    const [open, setOpen] = useState(false)
    const detailsId = useId()
    const { view, failed } = weights

    if (view.kind === "pain") {
        return (
            <Notice tone="danger" title={PAIN_TITLE[view.stop]}>
                <p>{view.stop === "set" ? "" : "통증이 느껴지면 바로 멈추세요. "}이 운동에는 중량을 추천하지 않아요.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                    <Button onClick={onEnd}>여기서 운동 마치기</Button>
                    {view.stop === "set" && (
                        <Button variant="danger-ghost" onClick={weights.clearPain}>
                            통증 표시 지우기
                        </Button>
                    )}
                    {view.stop === "condition" && (
                        <Button variant="danger-ghost" onClick={onCondition}>
                            컨디션 답변 바꾸기
                        </Button>
                    )}
                </div>
            </Notice>
        )
    }

    const hint = view.kind === "hint" ? view.hint : null

    if (hint?.recommendation.blocked) {
        const { reasons } = hint.recommendation
        return (
            <Notice tone="danger" title="이 운동은 지금 중량을 추천하지 않아요">
                {reasons.length > 0 ? (
                    <ul className="flex flex-col gap-1">
                        {reasons.map((reason, index) => (
                            <li key={index}>{reason}</li>
                        ))}
                    </ul>
                ) : (
                    <p>무리가 되면 여기서 마쳐도 괜찮아요.</p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                    <Button onClick={onEnd}>여기서 운동 마치기</Button>
                    <Button variant="danger-ghost" onClick={onCondition}>
                        {conditionOn ? "컨디션 답변 바꾸기" : "오늘 컨디션 반영하기"}
                    </Button>
                </div>
            </Notice>
        )
    }

    if (hint?.decision) return <DecidedHint hint={hint} weights={weights} unit={unit} />

    return (
        <section aria-label="중량 추천" className="flex flex-col gap-2 rounded-panel border border-hairline px-4 pt-3 pb-1">
            {hint ? (
                <OpenHint hint={hint} weights={weights} unit={unit} />
            ) : failed ? (
                <div className="flex items-center justify-between gap-3">
                    <p role="status" className="text-body-sm text-ink-2">
                        지금은 중량 추천을 받을 수 없어요. 계획한 중량으로 계속할 수 있어요.
                    </p>
                    <Button className="shrink-0" onClick={weights.retry}>
                        다시 받기
                    </Button>
                </div>
            ) : (
                <div aria-busy="true" className="flex items-center justify-between gap-3">
                    <p role="status" className="text-body-sm text-ink-2">
                        추천 중량을 확인하는 중…
                    </p>
                    <Skeleton className="h-6 w-20" />
                </div>
            )}
            <div className="flex flex-wrap justify-between gap-x-4">
                {hint && (
                    <button type="button" className={LINK_BUTTON} aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)}>
                        추천 근거
                        <ChevronDown className={cx("size-4 text-ink-2 transition-transform duration-150", open && "rotate-180")} aria-hidden />
                    </button>
                )}
                <button type="button" className={LINK_BUTTON} onClick={onCondition}>
                    {conditionOn ? "컨디션 반영 중 · 바꾸기" : "오늘 컨디션 반영하기"}
                </button>
            </div>
            <div id={detailsId} hidden={!open || !hint} className="border-t border-hairline pt-2">
                {hint && open && <WeightDetails recommendation={hint.recommendation} unit={unit} />}
            </div>
        </section>
    )
}

type HintProps = { hint: WeightHint; weights: WeightCardProps["weights"]; unit: WeightUnit }

function OpenHint({ hint, weights, unit }: HintProps) {
    const { weightKg, confidence, reasons, exploration } = hint.recommendation

    if (weightKg === null) {
        return (
            <div role="status">
                <p className="text-body font-bold text-ink">아직 추천할 중량이 없어요</p>
                <p className="text-body-sm text-ink-2">
                    {reasons[0] ?? (exploration ? "들 수 있는 중량으로 직접 맞춰 보세요." : "계획한 중량으로 계속할 수 있어요.")}
                </p>
            </div>
        )
    }

    const load = withLoadUnit(formatWeight(weightKg, unit), hint.recommendation.unit)
    return (
        <>
            <div role="status" className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="flex items-baseline gap-1.5 tabular-nums">
                        <span className="text-body-sm text-ink-2">추천 중량</span>
                        <span className="text-title font-extrabold text-ink">{load}</span>
                    </p>
                    <p className="flex gap-1">
                        {exploration && <Tag>탐색</Tag>}
                        <Tag>{CONFIDENCE_LABEL[confidence]}</Tag>
                    </p>
                </div>
                <p className="line-clamp-2 text-body-sm text-ink-2">
                    {reasons[0] ?? (exploration ? "기록이 적어 알맞은 중량을 찾는 세트예요." : "이번 추천에는 설명이 없어요.")}
                </p>
            </div>
            <div className="grid grid-cols-[auto_1fr] gap-2">
                <Button onClick={weights.reject}>쓰지 않기</Button>
                {/* Not a primary button: finishing the set stays the main action of the screen. */}
                <Button className="border-transparent! bg-tint! text-brand!" onClick={weights.accept}>
                    {exploration ? `${load} 시험해 보기` : isSameLoad(weights.currentKg, weightKg) ? "지금 중량 그대로" : `${load} 적용`}
                </Button>
            </div>
        </>
    )
}

function DecidedHint({ hint, weights, unit }: HintProps) {
    const load = withLoadUnit(formatWeight(hint.recommendation.weightKg, unit), hint.recommendation.unit)
    const changed = hint.decision === "ACCEPTED" && !isSameLoad(weights.currentKg, hint.recommendation.weightKg)
    return (
        <section aria-label="중량 추천" className="rounded-panel border border-hairline px-4 py-1">
            <div className="flex items-center justify-between gap-3">
                <p role="status" className="text-body-sm text-ink tabular-nums">
                    {hint.decision === "REJECTED" ? `${load} 추천을 쓰지 않아요` : changed ? `${load} 추천에서 바꿨어요` : `${load} 추천을 적용했어요`}
                </p>
                <Button variant="ghost" className="-mr-3 shrink-0" onClick={weights.undo}>
                    되돌리기
                </Button>
            </div>
            {(changed || hint.decision === "REJECTED") && (
                <div role="group" aria-label="추천과 다르게 한 이유, 선택" className="flex flex-wrap gap-1.5 pb-2">
                    {REASONS.map((reason) => (
                        <ToggleChip
                            key={reason}
                            pressed={hint.reason === reason}
                            onClick={() => weights.setReason(hint.reason === reason ? undefined : reason)}
                        >
                            {reason}
                        </ToggleChip>
                    ))}
                </div>
            )}
        </section>
    )
}
