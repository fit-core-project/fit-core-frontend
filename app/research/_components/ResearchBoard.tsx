"use client"

import { useState } from "react"
import { Download } from "lucide-react"
import { RemoteSection } from "@/app/admin/accounts/_components/parts"
import { useRemote } from "@/app/admin/accounts/_lib/accessSession"
import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { failureMessage, formatDateTime } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { Button, EmptyState, Notice, Section, ToggleChip } from "@/components/ui"
import { useStaffWrite } from "@/hooks/useStaffWrite"
import { PURPOSES, type Dictionary, type Purpose, type ReportMetric, type WeeklyReport } from "../_lib/researchApi"
import researchApi from "../_lib/researchClient"
import { PURPOSE_LABEL, csvName, formatContributors, formatMean, formatRange, formatWeek, groupByWeek, type ReportWeek } from "../_lib/researchModel"

const loadReports = (signal: AbortSignal) => researchApi.getReports(signal)
const loadDictionary = (signal: AbortSignal) => researchApi.getDictionary(signal)

/** About a month at a time. */
const WEEKS_AT_ONCE = 4

type ResearchBoardProps = {
    verifiedUntil: string | null
    /** The server no longer accepts this login here: ask again what it may do. */
    onAccessLost: () => void
}

export default function ResearchBoard({ verifiedUntil, onAccessLost }: ResearchBoardProps) {
    const reports = useRemote(loadReports)
    const dictionary = useRemote(loadDictionary)
    const [purpose, setPurpose] = useState<Purpose | null>(null)
    const [shown, setShown] = useState(WEEKS_AT_ONCE)

    // A grant can end, or its eight hours run out, while the page is open. Asked for by hand, so it cannot go in circles.
    if ([reports.remote, dictionary.remote].some((remote) => remote.phase === "failed" && remote.error.kind === "forbidden")) {
        return (
            <Notice title="연구 권한을 다시 확인해야 해요">
                <p>추가 인증 시간이 지났거나 권한이 바뀌었을 수 있어요.</p>
                <Button className="mt-2" onClick={onAccessLost}>
                    다시 확인
                </Button>
            </Notice>
        )
    }

    const definitions = dictionary.remote.phase === "ready" ? dictionary.remote.data : null
    return (
        <div className="page-stack">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div role="group" aria-label="볼 분야" className="flex flex-wrap gap-2">
                    {[null, ...PURPOSES].map((value) => (
                        <ToggleChip
                            key={value ?? "ALL"}
                            pressed={purpose === value}
                            onClick={() => {
                                setPurpose(value)
                                setShown(WEEKS_AT_ONCE)
                            }}
                        >
                            {value ? PURPOSE_LABEL[value] : "전체"}
                        </ToggleChip>
                    ))}
                </div>
                <ExportButton purpose={purpose} empty={reports.remote.phase !== "ready" || groupByWeek(reports.remote.data.reports, purpose).length === 0} />
            </div>
            <div className="page-grid">
                <RemoteSection remote={reports.remote} label="주간 집계" onRetry={reports.reload}>
                    {(data) => {
                        const weeks = groupByWeek(data.reports, purpose)
                        if (weeks.length === 0) {
                            return <EmptyState title="아직 집계가 없어요" body="월요일부터 일요일까지 한 주가 끝나면 자동으로 만들어져요." />
                        }
                        return (
                            <div className="page-stack min-w-0">
                                <p className="text-body-sm text-ink-2">
                                    {data.minContributors}명 이상일 때만 평균을 보여요. 사람 수는 정확한 값이 아니라 내림한 값이에요. 한 번 만든 집계는 바뀌지 않아요.
                                </p>
                                {weeks.slice(0, shown).map((week) => (
                                    <WeekSection key={week.weekStart} week={week} dictionary={definitions} />
                                ))}
                                {weeks.length > shown && (
                                    <Button size="lg" block onClick={() => setShown((count) => count + WEEKS_AT_ONCE)}>
                                        이전 주 더 보기
                                    </Button>
                                )}
                            </div>
                        )
                    }}
                </RemoteSection>
                <Section title="항목 정의서">
                    <RemoteSection remote={dictionary.remote} label="항목 정의서" onRetry={dictionary.reload}>
                        {(data) => <DictionaryView dictionary={data} purpose={purpose} />}
                    </RemoteSection>
                </Section>
            </div>
            {verifiedUntil && <p className="text-body-sm tabular-nums text-ink-2">추가 인증은 {formatDateTime(verifiedUntil)}까지 이어져요.</p>}
        </div>
    )
}

function WeekSection({ week, dictionary }: { week: ReportWeek; dictionary: Dictionary | null }) {
    return (
        <Section title={formatWeek(week)}>
            {week.reports.map((report) => (
                <ReportTable key={report.purpose} report={report} dictionary={dictionary} />
            ))}
        </Section>
    )
}

function ReportTable({ report, dictionary }: { report: WeeklyReport; dictionary: Dictionary | null }) {
    const describe = ({ metric }: ReportMetric) => dictionary?.metrics.find((item) => item.metric === metric && item.purpose === report.purpose)?.description
    return (
        <div>
            <table className="w-full table-fixed border-y border-hairline text-left text-body-sm">
                <caption className="pb-2 text-left text-body font-bold text-ink">{PURPOSE_LABEL[report.purpose]}</caption>
                <thead>
                    <tr className="border-b border-hairline text-ink-2">
                        <th scope="col" className="w-1/2 py-2 pr-3 font-medium">
                            항목
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">
                            평균
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                            포함된 사람
                        </th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                    {report.metrics.map((item) => {
                        const description = describe(item)
                        return (
                            <tr key={item.metric} className="align-top">
                                <th scope="row" className="py-3 pr-3 font-normal">
                                    <span translate="no" className="block font-mono break-words text-ink">
                                        {item.metric}
                                    </span>
                                    {description && <span className="block break-words text-ink-2">{description}</span>}
                                </th>
                                {item.value ? (
                                    <>
                                        <td className="py-3 pr-3 text-right font-bold tabular-nums text-ink">{formatMean(item.value.mean, item.unit)}</td>
                                        <td className="py-3 text-right tabular-nums text-ink">{formatContributors(item.value.contributors)}</td>
                                    </>
                                ) : (
                                    <td colSpan={2} className="py-3 text-right text-ink-2">
                                        보호를 위해 표시하지 않음
                                    </td>
                                )}
                            </tr>
                        )
                    })}
                </tbody>
            </table>
            {dictionary && dictionary.version !== report.dictionaryVersion && (
                <p className="mt-2 text-body-sm text-ink">이 집계는 이전 정의서({report.dictionaryVersion})로 만들었어요. 지금 정의와 다를 수 있어요.</p>
            )}
        </div>
    )
}

function DictionaryView({ dictionary, purpose }: { dictionary: Dictionary; purpose: Purpose | null }) {
    const metrics = dictionary.metrics.filter((item) => !purpose || item.purpose === purpose)
    return (
        <div className="flex flex-col gap-4 text-body-sm text-ink">
            <p className="whitespace-pre-line">{dictionary.usage}</p>
            {dictionary.limitations.length > 0 && (
                <div>
                    <h3 className="font-bold">해석할 때 주의할 점</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                        {dictionary.limitations.map((item) => (
                            <li key={item}>{item}</li>
                        ))}
                    </ul>
                </div>
            )}
            <dl aria-label="집계 항목" className="divide-y divide-hairline border-y border-hairline">
                {metrics.map((item) => (
                    <div key={`${item.purpose}:${item.metric}`} className="py-3">
                        <dt translate="no" className="font-mono font-bold break-words">
                            {item.metric}
                        </dt>
                        {item.description && <dd>{item.description}</dd>}
                        <dd className="text-ink-2">{formatRange(item)}</dd>
                    </div>
                ))}
            </dl>
            <details>
                <summary className="flex min-h-11 cursor-pointer items-center font-bold">CSV 열 설명</summary>
                <dl className="divide-y divide-hairline border-y border-hairline">
                    {dictionary.fields.map((field) => (
                        <div key={field.name} className="py-3">
                            <dt translate="no" className="font-mono break-words">
                                {field.name} <span className="text-ink-2">({field.type})</span>
                            </dt>
                            {field.description && <dd className="text-ink-2">{field.description}</dd>}
                        </div>
                    ))}
                </dl>
            </details>
            <p className="text-ink-2">정의서 버전 {dictionary.version}</p>
        </div>
    )
}

function saveFile(file: Blob, name: string) {
    const url = URL.createObjectURL(file)
    const link = document.createElement("a")
    link.href = url
    link.download = name
    link.click()
    // The browser has taken the file by the next tick; until then the address must stay valid.
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function ExportButton({ purpose, empty }: { purpose: Purpose | null; empty: boolean }) {
    const { busy, send } = useStaffWrite()
    const [failure, setFailure] = useState<TrainerAdminError | null>(null)

    const save = async () => {
        setFailure(null)
        const sent = await send(() => researchApi.exportCsv(purpose))
        if (sent?.ok) saveFile(sent.value, csvName(purpose, new Date()))
        else if (sent) setFailure(sent.error)
    }

    return (
        <div className="flex flex-col gap-2 sm:items-end">
            <Button className="self-start sm:self-auto" icon={<Download className="size-4" aria-hidden />} loading={busy} disabled={empty} onClick={() => void save()}>
                {purpose ? `${PURPOSE_LABEL[purpose]} 집계` : "전체 집계"} CSV로 저장
            </Button>
            {failure && (
                <p role="alert" className="text-body-sm text-danger-ink">
                    저장하지 못했어요. {failureMessage(failure).title}.
                </p>
            )}
        </div>
    )
}
