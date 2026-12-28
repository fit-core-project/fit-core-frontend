"use client"

import { useCallback, useState } from "react"
import coachingApi from "@/app/coaching/coachingApi"
import { coachingErrorMessage, dateLabel, percentLabel, scoreLabel } from "@/app/coaching/coachingLogic"
import type { CheckIn, CheckInScores, WeeklyReport } from "@/app/coaching/coachingTypes"
import { useCoachingResource } from "@/app/coaching/useCoachingResource"
import { Button, Notice, Section, Skeleton, Surface, ToggleChip } from "@/components/ui"
import { getKstToday } from "@/utils/date"

const WEEKS = 8

/** Member-only. Nothing here is sent to or readable by a trainer. */
export default function ReportPanel() {
    const load = useCallback(async (signal: AbortSignal) => {
        const [reports, checkIns] = await Promise.all([coachingApi.weeklyReports(WEEKS, signal), coachingApi.checkIns(signal)])
        return { reports, checkIns }
    }, [])
    const { status, data, message, reload } = useCoachingResource(load)

    if (status === "loading") return <Skeleton className="h-64 rounded-panel" />
    if (status === "error" || !data) {
        return (
            <Notice tone="danger" title="리포트를 불러오지 못했어요">
                <p>{message}</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }
    return (
        <div className="flex min-w-0 flex-col gap-8">
            <Notice>주간 리포트와 컨디션 기록은 나만 볼 수 있어요. 트레이너에게 전달되지 않아요.</Notice>
            <WeeklySummary reports={data.reports} />
            <CheckInSection checkIns={data.checkIns} onChanged={reload} />
        </div>
    )
}

export function WeeklySummary({ reports }: { reports: WeeklyReport[] }) {
    const [picked, setPicked] = useState<string | null>(null)
    const report = reports.find((week) => week.weekStart === picked) ?? reports.at(-1)
    if (!report) return null
    const items = [
        { label: "운동한 날", value: `${report.completedDays}일` },
        { label: "완료한 세트", value: `${report.validSets}세트` },
        { label: "총 중량", value: report.volumeKg === null ? "기록 없음" : `${report.volumeKg.toLocaleString("ko-KR")}kg` },
        {
            label: "일정 수행률",
            value: report.plannedDays === 0 ? "일정 없음" : percentLabel(report.adherenceRate),
            note: report.dueDays > 0 ? `${report.dueDays}일 중 ${report.doneDays}일` : undefined,
        },
        { label: "에너지 평균", value: scoreLabel(report.avgEnergy) },
        { label: "수면 평균", value: scoreLabel(report.avgSleepQuality) },
        { label: "근육통 평균", value: scoreLabel(report.avgSoreness) },
    ]
    return (
        <Section title="주간 리포트">
            <p className="text-body-sm text-ink-2">
                {dateLabel(report.weekStart)} ~ {dateLabel(report.weekEnd)}
                {report.inProgress && " · 이번 주 오늘까지"}
            </p>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {items.map((item) => (
                    <Surface key={item.label} tone="sunken">
                        <dt className="text-caption text-ink-2">{item.label}</dt>
                        <dd className="mt-1 text-body font-bold tabular-nums text-ink">
                            {item.value}
                            {item.note && <span className="block text-caption font-normal text-ink-2">{item.note}</span>}
                        </dd>
                    </Surface>
                ))}
            </dl>
            <h3 className="mt-2 text-body font-bold text-ink">최근 {reports.length}주 운동한 날</h3>
            <ul className="grid grid-cols-8 items-end gap-1">
                {reports.map((week) => (
                    <li key={week.weekStart}>
                        <button
                            type="button"
                            aria-pressed={week === report}
                            aria-label={`${dateLabel(week.weekStart)} 주, 운동 ${week.completedDays}일`}
                            onClick={() => setPicked(week.weekStart)}
                            className="flex min-h-11 w-full flex-col items-center justify-end gap-1 rounded-control py-1 hover:bg-surface"
                        >
                            <span aria-hidden className="text-caption font-bold tabular-nums text-ink">{week.completedDays}</span>
                            <span
                                aria-hidden
                                className={`w-full rounded-lg ${week === report ? "bg-brand" : "bg-rail"}`}
                                style={{ height: `${4 + week.completedDays * 10}px` }}
                            />
                            <span aria-hidden className="text-caption tabular-nums text-ink-2">
                                {Number(week.weekStart.slice(5, 7))}/{Number(week.weekStart.slice(8))}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        </Section>
    )
}

const SCALES: { key: keyof CheckInScores; label: string; low: string; high: string }[] = [
    { key: "energy", label: "에너지", low: "매우 낮음", high: "매우 높음" },
    { key: "sleepQuality", label: "수면", low: "매우 나쁨", high: "매우 좋음" },
    { key: "soreness", label: "근육통", low: "거의 없음", high: "매우 심함" },
]

function CheckInSection({ checkIns, onChanged }: { checkIns: CheckIn[]; onChanged: () => void }) {
    const [today] = useState(getKstToday)
    const saved = checkIns.find((entry) => entry.date === today)
    const [scores, setScores] = useState<Partial<CheckInScores>>(() =>
        saved ? { energy: saved.energy, sleepQuality: saved.sleepQuality, soreness: saved.soreness } : {},
    )
    const [agreed, setAgreed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const { energy, sleepQuality, soreness } = scores
    const complete = energy !== undefined && sleepQuality !== undefined && soreness !== undefined

    const run = async (action: () => Promise<unknown>) => {
        if (busy) return
        setBusy(true)
        setError(null)
        try {
            await action()
            setAgreed(false)
            onChanged()
        } catch (failure) {
            setError(coachingErrorMessage(failure))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Section title="오늘 컨디션">
            <Surface className="flex flex-col gap-4">
                {SCALES.map((scale) => (
                    <div key={scale.key} role="group" aria-label={scale.label} className="flex flex-col gap-2">
                        <p className="flex flex-wrap justify-between gap-x-2 text-body-sm">
                            <span className="font-bold text-ink">{scale.label}</span>
                            <span className="text-ink-2">1 {scale.low} · 5 {scale.high}</span>
                        </p>
                        <div className="grid grid-cols-5 gap-2">
                            {[1, 2, 3, 4, 5].map((value) => (
                                <ToggleChip
                                    key={value}
                                    pressed={scores[scale.key] === value}
                                    aria-label={`${scale.label} ${value}점`}
                                    onClick={() => setScores((current) => ({ ...current, [scale.key]: value }))}
                                >
                                    {value}
                                </ToggleChip>
                            ))}
                        </div>
                    </div>
                ))}
                <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                    <input type="checkbox" className="size-5 shrink-0" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
                    <span>오늘 컨디션을 나만 보는 기록으로 저장할게요. 저장하지 않아도 다른 기능은 그대로 쓸 수 있어요.</span>
                </label>
                {error && <Notice tone="danger">{error}</Notice>}
                <Button
                    variant="primary"
                    loading={busy}
                    disabled={!complete || !agreed}
                    onClick={() => {
                        if (complete) void run(() => coachingApi.saveCheckIn(today, { energy, sleepQuality, soreness }, agreed))
                    }}
                >
                    {saved ? "오늘 기록 수정하기" : "오늘 기록 저장하기"}
                </Button>
            </Surface>
            {checkIns.length > 0 && (
                <Surface className="flex flex-col gap-1">
                    <h3 className="text-body-sm font-bold text-ink">최근 4주 기록</h3>
                    <ul>
                        {checkIns.map((entry) => (
                            <li key={entry.date} className="flex items-center justify-between gap-2 border-b border-hairline py-1 last:border-0">
                                <span className="text-body-sm text-ink">
                                    {dateLabel(entry.date)}
                                    <span className="block text-caption text-ink-2">
                                        에너지 {entry.energy} · 수면 {entry.sleepQuality} · 근육통 {entry.soreness}
                                    </span>
                                </span>
                                <Button
                                    variant="danger-ghost"
                                    disabled={busy}
                                    aria-label={`${dateLabel(entry.date)} 컨디션 기록 삭제`}
                                    onClick={() => void run(() => coachingApi.deleteCheckIn(entry.date))}
                                >
                                    삭제
                                </Button>
                            </li>
                        ))}
                    </ul>
                    <Button
                        variant="danger-ghost"
                        disabled={busy}
                        onClick={() => {
                            if (window.confirm("4주보다 오래된 기록까지 컨디션 기록을 모두 삭제할까요? 되돌릴 수 없어요.")) void run(coachingApi.deleteAllCheckIns)
                        }}
                    >
                        컨디션 기록 모두 삭제
                    </Button>
                </Surface>
            )}
        </Section>
    )
}
