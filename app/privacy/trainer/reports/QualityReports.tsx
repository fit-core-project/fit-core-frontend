"use client"

import { useEffect, useState } from "react"
import { Button, EmptyState, Notice, Section, Skeleton, Surface } from "@/components/ui"
import privacyApi, { type FeatureQuality, type LatencyBucket, type QualityReport } from "../privacyApi"
import { httpStatus } from "../privacyView"

const FEATURE_LABEL: Record<string, string> = {
    ROUTINE: "AI 루틴",
    QUICKLOG: "빠른 기록",
    DIET: "식단 분석",
    SUPPLEMENT: "영양제 상담",
    STT: "음성 입력",
}

const CORRECTION_LABEL: Record<string, string> = {
    EXERCISE_REPLACED: "운동 교체",
    EXERCISE_ADDED: "운동 추가",
    EXERCISE_REMOVED: "운동 삭제",
    ORDER_CHANGED: "순서 변경",
    SET_COUNT_CHANGED: "세트 수 변경",
    REPS_CHANGED: "횟수 변경",
    WEIGHT_CHANGED: "무게 변경",
    REST_CHANGED: "휴식 변경",
}

const LATENCY_LABEL: Record<LatencyBucket, string> = {
    LT_1S: "1초 미만",
    LT_3S: "1~3초",
    LT_10S: "3~10초",
    LT_30S: "10~30초",
    GE_30S: "30초 이상",
}

/** The server decides who may read this; a role stored in the browser is not checked here. */
export default function QualityReports() {
    const [reports, setReports] = useState<QualityReport[] | null>(null)
    const [failure, setFailure] = useState<"forbidden" | "off" | "error" | null>(null)
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let cancelled = false
        privacyApi
            .getReports()
            .then((data) => {
                if (cancelled) return
                setReports(data)
                setFailure(null)
            })
            .catch((error) => {
                if (cancelled) return
                const status = httpStatus(error)
                setFailure(status === 403 ? "forbidden" : status === 404 ? "off" : "error")
            })
        return () => {
            cancelled = true
        }
    }, [attempt])

    if (failure === "forbidden") return <EmptyState title="볼 수 있는 권한이 없어요" />
    if (failure === "off") return <EmptyState title="품질 집계가 꺼져 있어요" />
    if (failure === "error") {
        return (
            <Notice tone="danger" title="보고서를 불러오지 못했어요">
                <Button
                    className="mt-2"
                    onClick={() => {
                        setFailure(null)
                        setAttempt((n) => n + 1)
                    }}
                >
                    다시 불러오기
                </Button>
            </Notice>
        )
    }
    if (!reports) return <Skeleton className="h-60 rounded-panel" />
    if (reports.length === 0) {
        return <EmptyState title="아직 보고서가 없어요" body="월, 수, 금 새벽에 만들어요." />
    }

    return (
        <div className="flex flex-col gap-8">
            {reports.map((report) => (
                <Section key={report.from} title={`${report.from} ~ ${report.through}`}>
                    <ul className="grid gap-3 sm:grid-cols-2">
                        {report.features.map((feature) => (
                            <li key={feature.feature}>
                                <Surface className="flex h-full flex-col gap-2 text-body-sm">
                                    <h3 className="font-bold text-ink">
                                        {FEATURE_LABEL[feature.feature] ?? feature.feature}
                                    </h3>
                                    <FeatureNumbers feature={feature} minCohort={report.minCohort} />
                                </Surface>
                            </li>
                        ))}
                    </ul>

                    <h3 className="text-body font-bold text-ink">동의한 회원이 고친 유형</h3>
                    {report.corrections.length === 0 ? (
                        <p className="text-body-sm text-ink-2">{report.minCohort}명 이상 모인 유형이 없어요.</p>
                    ) : (
                        <ul className="flex flex-col gap-1 text-body-sm text-ink-2">
                            {report.corrections.map((correction) => (
                                <li key={`${correction.feature}:${correction.type}`}>
                                    {FEATURE_LABEL[correction.feature] ?? correction.feature} ·{" "}
                                    {CORRECTION_LABEL[correction.type] ?? correction.type}: {correction.members}명
                                </li>
                            ))}
                        </ul>
                    )}

                    {report.testSuggestions.length > 0 && (
                        <>
                            <h3 className="text-body font-bold text-ink">가상 자료 테스트 제안</h3>
                            <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink-2">
                                {report.testSuggestions.map((suggestion) => (
                                    <li key={suggestion}>{suggestion}</li>
                                ))}
                            </ul>
                        </>
                    )}
                </Section>
            ))}
        </div>
    )
}

function FeatureNumbers({ feature, minCohort }: { feature: FeatureQuality; minCohort: number }) {
    if (feature.suppressed) {
        return <p className="text-ink-2">하루 이용자 {minCohort}명 이상이 확인되지 않아 표시하지 않아요.</p>
    }
    const latency = (bucket: LatencyBucket | null) => (bucket ? LATENCY_LABEL[bucket] : "측정 안 됨")
    return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-ink-2 [&_dd]:text-ink [&_dd]:tabular-nums">
            <dt>요청</dt>
            <dd>{feature.requests}건</dd>
            <dt>대체 응답</dt>
            <dd>{feature.fallbackPercent}%</dd>
            <dt>실패</dt>
            <dd>{feature.failurePercent}%</dd>
            <dt>응답 시간 중간값</dt>
            <dd>{latency(feature.latencyP50)}</dd>
            <dt>응답 시간 상위 5%</dt>
            <dd>{latency(feature.latencyP95)}</dd>
            {feature.errorCodes.map((error) => (
                <div key={error.code} className="contents">
                    <dt className="break-all">{error.code}</dt>
                    <dd>{error.count}건</dd>
                </div>
            ))}
        </dl>
    )
}
