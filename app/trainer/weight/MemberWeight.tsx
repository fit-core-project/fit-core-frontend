"use client"

import { useCallback, useMemo, useState, type ReactNode } from "react"
import { Button, ButtonLink, EmptyState, Notice, Section, Skeleton, Surface, Tag, ToggleChip } from "@/components/ui"
import { getKstToday } from "@/utils/date"
import type { TrainerLink } from "../contract"
import { memberLabels } from "../help/helpText"
import { type Outcome, OutcomeNotice } from "../members/useMembershipAction"
import { MEMBERS_PATH } from "../members/membersModel"
import { ResourceView } from "../shared"
import { type AccountResource, useAccountResource } from "../useAccountResource"
import { equipmentName } from "./PrescriptionForm"
import { PrescriptionSummary } from "./PrescriptionSummary"
import { type LiveRead, useLiveRead } from "./useLiveRead"
import { useOneAtATime } from "./useOneAtATime"
import weightApi, { type Analytics, type EquipmentError, type Sharing } from "./weightApi"
import {
    classifyWeightError,
    DECISION_LABEL,
    EQUIPMENT_PATH,
    exerciseNames,
    formatKg,
    isDenied,
    isUnanswered,
    namesOf,
    startErrorText,
    weightErrorText,
} from "./weightModel"

const SHARES_PATH = "/trainer/shares"

/**
 * Everything the feedback endpoint gives a trainer (WEIGHT-api.md). Keep both in step. It answers with the latest results,
 * and nothing says that those from before the consent are left out.
 */
const VISIBLE = [
    "운동 이름, 앱이 추천한 무게와 내가 추천을 쓴 방식",
    "실제 무게, 횟수, RIR, 세트 종류, 휴식 시간, 기록한 날짜",
    "실패, 자세 무너짐, 통증 여부와 내가 적은 이유, 멈춘 이유",
    "공유를 켜기 전에 남긴 최근 기록도 보일 수 있어요",
]

/** The member's two separate choices, both off until the member turns them on, and what the trainer set. */
export function MemberWeight({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const loadSharing = useCallback(() => weightApi.sharing(accountId), [accountId])
    const sharing = useLiveRead(loadSharing)
    const trainers = useAccountResource(accountId, weightApi.links, onForbidden)
    const [stopping, setStopping] = useState(false)
    const shared = sharing.status === "ready" && sharing.data.enabled && !stopping

    return (
        <div className="page-grid">
            <div className="page-stack">
                <SharingSection accountId={accountId} sharing={sharing} trainers={trainers} onStopping={setStopping} />
                {shared && <ReceivedPrescriptions accountId={accountId} />}
            </div>
            <div className="page-stack">
                <AnalyticsSection accountId={accountId} />
                <Section title="따로 고르는 공유">
                    <Surface className="flex flex-col gap-3">
                        <p className="text-body-sm text-ink-2">헬스장 장비와 운동 기록은 여기서 켜는 공유에 들어 있지 않아요. 각각의 화면에서 하나씩 골라요.</p>
                        <div className="flex flex-wrap gap-2">
                            <ButtonLink href={EQUIPMENT_PATH} prefetch={false}>
                                헬스장 장비
                            </ButtonLink>
                            <ButtonLink href={SHARES_PATH}>운동 기록 공유</ButtonLink>
                        </div>
                    </Surface>
                </Section>
            </div>
        </div>
    )
}

function SharingSection({
    accountId,
    sharing,
    trainers,
    onStopping,
}: {
    accountId: string
    sharing: LiveRead<Sharing>
    trainers: AccountResource<TrainerLink[]>
    onStopping: (stopping: boolean) => void
}) {
    const { busy, run } = useOneAtATime()
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const start = (trainer: TrainerLink) =>
        void run(async () => {
            setOutcome(null)
            try {
                const answer = await weightApi.startSharing(accountId, trainer.linkId)
                sharing.apply(() => answer)
                setOutcome(
                    answer.enabled
                        ? { tone: "info", text: "무게 공유를 켰어요. 언제든지 여기서 끌 수 있어요." }
                        : { tone: "danger", text: "공유가 켜지지 않았어요. 지금 상태를 확인하고 다시 해 주세요." },
                )
            } catch (cause) {
                const kind = classifyWeightError(cause)
                if (isUnanswered(kind)) {
                    setOutcome({ tone: "danger", text: "공유가 켜졌는지 확인하지 못했어요. 아래에서 지금 상태를 확인해 주세요." })
                    sharing.reload()
                } else {
                    setOutcome({ tone: "danger", text: startErrorText(kind) })
                    if (isDenied(kind) || kind === "badRequest") trainers.reload()
                }
            }
        })

    /** One tap. It works from any state, also when the state could not be read. */
    const stop = () =>
        void run(async () => {
            setOutcome(null)
            onStopping(true)
            try {
                const answer = await weightApi.stopSharing(accountId)
                sharing.apply(() => answer)
                setOutcome(
                    answer.enabled
                        ? { tone: "danger", text: "공유가 아직 켜져 있어요. 다시 꺼 주세요." }
                        : { tone: "info", text: "무게 공유를 껐어요. 이제 트레이너가 무게 기록을 볼 수 없어요." },
                )
            } catch (cause) {
                const kind = classifyWeightError(cause)
                setOutcome({
                    tone: "danger",
                    text: `공유가 꺼졌는지 확인하지 못했어요. 아직 트레이너에게 보일 수 있어요. ${isUnanswered(kind) ? "아래에서 지금 상태를 확인해 주세요." : weightErrorText(kind)}`,
                })
                sharing.reload()
            } finally {
                onStopping(false)
            }
        })

    return (
        <Section
            title="트레이너에게 무게 공유"
            action={sharing.status === "ready" ? <Tag>{sharing.data.enabled ? "공유 중" : "꺼짐"}</Tag> : undefined}
        >
            <OutcomeNotice outcome={outcome} />
            {sharing.status === "loading" ? (
                <Skeleton className="h-60 rounded-panel" />
            ) : sharing.status !== "ready" ? (
                <Notice tone="danger" title="공유 상태를 확인하지 못했어요">
                    <p>
                        {sharing.status === "denied" ? "지금은 이 기능을 쓸 수 없어요." : weightErrorText(sharing.error)} 운동과 기록은 그대로 쓸 수 있어요.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <Button disabled={busy} onClick={sharing.reload}>
                            다시 불러오기
                        </Button>
                        <Button variant="danger-ghost" loading={busy} onClick={stop}>
                            무게 공유 끄기
                        </Button>
                    </div>
                </Notice>
            ) : sharing.data.enabled ? (
                <SharingOn sharing={sharing.data} trainers={trainers.data} busy={busy} onStop={stop} />
            ) : (
                <ResourceView resource={trainers} errorTitle="연결된 트레이너를 확인하지 못했어요">
                    {(rows) => <SharingOff trainers={rows} busy={busy} onStart={start} />}
                </ResourceView>
            )}
        </Section>
    )
}

function VisibleList() {
    return (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
            {VISIBLE.map((line) => (
                <li key={line}>{line}</li>
            ))}
        </ul>
    )
}

export function SharingOn({
    sharing,
    trainers,
    busy,
    onStop,
}: {
    sharing: Sharing
    trainers: readonly TrainerLink[] | null
    busy: boolean
    onStop: () => void
}) {
    // Named only when the server said who. With several trainers anything else would be a guess.
    const trainer = trainers?.find((item) => item.linkId === sharing.linkId)
    return (
        <Surface className="flex flex-col gap-4">
            <p className="text-body font-bold break-words text-ink">
                {trainer ? `${trainer.partnerAlias} 트레이너가 내 무게 기록을 볼 수 있어요.` : "연결된 트레이너 한 명이 내 무게 기록을 볼 수 있어요."}
            </p>
            <details>
                <summary className="min-h-11 cursor-pointer py-2.5 text-body-sm font-medium text-ink">트레이너에게 보이는 내용</summary>
                <VisibleList />
            </details>
            <Button size="lg" block variant="danger-ghost" className="border border-danger/30" loading={busy} onClick={onStop}>
                무게 공유 끄기
            </Button>
            <p className="text-caption text-ink-2">끄면 바로 볼 수 없게 돼요. 트레이너 연결과 다른 공유는 그대로예요.</p>
        </Surface>
    )
}

export function SharingOff({ trainers, busy, onStart }: { trainers: readonly TrainerLink[]; busy: boolean; onStart: (trainer: TrainerLink) => void }) {
    const [linkId, setLinkId] = useState<string | null>(null)

    if (trainers.length === 0) {
        return (
            <EmptyState
                title="연결된 트레이너가 없어요"
                body="트레이너가 회원 신청을 승인하면 무게 공유를 켤 수 있어요."
                action={<ButtonLink href={MEMBERS_PATH}>회원 신청 보기</ButtonLink>}
            />
        )
    }

    const trainer = trainers.length === 1 ? trainers[0] : trainers.find((item) => item.linkId === linkId)
    const labels = memberLabels(trainers)
    return (
        <Surface className="flex flex-col gap-4">
            {trainers.length > 1 && (
                <div role="group" aria-label="공유할 트레이너" className="flex flex-wrap gap-2">
                    {trainers.map((item) => (
                        <ToggleChip key={item.linkId} pressed={item.linkId === linkId} disabled={busy} onClick={() => setLinkId(item.linkId)}>
                            {labels.get(item.linkId)}
                        </ToggleChip>
                    ))}
                </div>
            )}
            {trainer ? (
                <>
                    <div>
                        <p className="text-body font-bold break-words text-ink">{trainer.partnerAlias} 트레이너에게 보이게 될 내용</p>
                        <p className="mt-0.5 text-body-sm text-ink-2">통증처럼 건강과 관련된 내용도 들어 있어요.</p>
                    </div>
                    <VisibleList />
                    <p className="text-body-sm text-ink">
                        켜면 이 트레이너가 운동마다 무게, 상한, 횟수, 디로드를 정할 수 있고, 앱의 추천 무게도 그 처방에 맞춰 달라져요.
                    </p>
                    <div className="rounded-control bg-surface p-3">
                        <p className="text-body-sm text-ink-2">이 트레이너에게 운동 기록을 하나 이상 공유하고 있어야 켤 수 있어요.</p>
                        <ButtonLink href={SHARES_PATH} variant="ghost" className="-ml-3">
                            운동 기록 공유 확인하기
                        </ButtonLink>
                    </div>
                    <Agreement
                        key={trainer.linkId}
                        text={`위 내용을 확인했고, ${trainer.partnerAlias} 트레이너에게 제공하는 데 동의해요. (선택)`}
                        action="무게 공유 켜기"
                        busy={busy}
                        onAgree={() => onStart(trainer)}
                    />
                </>
            ) : (
                <p className="text-body-sm text-ink-2">무게 기록을 공유할 트레이너를 고르세요.</p>
            )}
        </Surface>
    )
}

/** Mount with a key per choice, so the box always starts empty. */
function Agreement({ text, action, busy, onAgree }: { text: ReactNode; action: string; busy: boolean; onAgree: () => void }) {
    const [checked, setChecked] = useState(false)
    return (
        <>
            <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-[var(--color-brand)]"
                    checked={checked}
                    disabled={busy}
                    onChange={(event) => setChecked(event.target.checked)}
                />
                <span className="min-w-0 break-words">{text}</span>
            </label>
            <Button variant="primary" size="lg" block disabled={!checked} loading={busy} onClick={onAgree}>
                {action}
            </Button>
        </>
    )
}

/** Read-only. Mounted only while sharing is on, so nothing stays here after it is turned off. */
function ReceivedPrescriptions({ accountId }: { accountId: string }) {
    const load = useCallback(() => weightApi.myPrescriptions(accountId), [accountId])
    const { status, data, error, reload } = useLiveRead(load)
    const catalog = useAccountResource(accountId, weightApi.exercises)
    const names = useMemo(() => {
        const known = new Map((catalog.data ?? []).map(({ id, name }) => [id, name]))
        return exerciseNames(
            (data ?? []).map((row) => row.exerciseId),
            known,
        )
    }, [catalog.data, data])
    const today = getKstToday()

    return (
        <Section title="트레이너가 정한 무게">
            {status === "loading" ? (
                <Skeleton className="h-40 rounded-panel" />
            ) : status !== "ready" ? (
                <Notice tone="danger" title="처방을 불러오지 못했어요">
                    <p>{status === "denied" ? "지금은 볼 수 없어요." : weightErrorText(error)}</p>
                    <Button className="mt-2" onClick={reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            ) : data.length === 0 ? (
                <EmptyState title="아직 받은 처방이 없어요" body="트레이너가 운동별 무게를 정하면 여기에 보여요." />
            ) : (
                <Surface>
                    <ul className="flex flex-col divide-y divide-hairline">
                        {data.map((row) => (
                            <li key={row.exerciseId} className="py-4 first:pt-0 last:pb-0">
                                <PrescriptionSummary name={names.get(row.exerciseId) ?? ""} item={row} today={today} />
                            </li>
                        ))}
                    </ul>
                    <p className="mt-4 text-caption text-ink-2">앱의 추천 무게는 이 처방에 맞춰져요. 실제로 쓸 무게는 언제나 내가 정해요.</p>
                </Surface>
            )}
        </Section>
    )
}

/** A consent of its own: it has nothing to do with the trainer, and sharing works without it. */
function AnalyticsSection({ accountId }: { accountId: string }) {
    const load = useCallback(() => weightApi.analyticsConsent(accountId), [accountId])
    const consent = useLiveRead(load)
    const { busy, run } = useOneAtATime()
    const [turningOff, setTurningOff] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const change = (enabled: boolean) =>
        void run(async () => {
            setOutcome(null)
            setTurningOff(!enabled)
            try {
                const answer = await weightApi.setAnalyticsConsent(accountId, enabled)
                consent.apply(() => answer)
                if (answer === enabled) setOutcome({ tone: "info", text: enabled ? "추천 분석을 켰어요." : "추천 분석을 껐어요." })
                else setOutcome({ tone: "danger", text: "바뀌지 않았어요. 지금 상태를 확인하고 다시 해 주세요." })
            } catch (cause) {
                const kind = classifyWeightError(cause)
                setOutcome({ tone: "danger", text: isUnanswered(kind) ? "바뀌었는지 확인하지 못했어요. 아래에서 지금 상태를 확인해 주세요." : weightErrorText(kind) })
                consent.reload()
            }
            setTurningOff(false)
        })

    return (
        <Section title="내 추천 분석" action={consent.status === "ready" ? <Tag>{consent.data ? "켜짐" : "꺼짐"}</Tag> : undefined}>
            <OutcomeNotice outcome={outcome} />
            {consent.status === "loading" ? (
                <Skeleton className="h-40 rounded-panel" />
            ) : consent.status !== "ready" ? (
                <Notice tone="danger" title="분석 상태를 확인하지 못했어요">
                    <p>{consent.status === "denied" ? "지금은 이 기능을 쓸 수 없어요." : weightErrorText(consent.error)}</p>
                    <Button className="mt-2" onClick={consent.reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            ) : (
                <Surface className="flex flex-col gap-4">
                    {consent.data ? (
                        <>
                            {!turningOff && <MyAnalytics accountId={accountId} />}
                            <Button block loading={busy} onClick={() => change(false)}>
                                추천 분석 끄기
                            </Button>
                        </>
                    ) : (
                        <>
                            <p className="text-body-sm text-ink">
                                추천 무게와 실제 결과를 모아 얼마나 맞았는지 보여 줘요. 동의한 뒤 주기적으로 계산하고, 끄지 않으면 계속돼요. 동의하지 않아도 무게
                                추천과 공유는 그대로 쓸 수 있어요.
                            </p>
                            <Agreement text="내 추천 결과를 분석하는 데 동의해요. (선택)" action="추천 분석 켜기" busy={busy} onAgree={() => change(true)} />
                        </>
                    )}
                </Surface>
            )}
        </Section>
    )
}

function MyAnalytics({ accountId }: { accountId: string }) {
    const load = useCallback(() => weightApi.myAnalytics(accountId), [accountId])
    const { status, data, error, reload } = useLiveRead(load)
    if (status === "loading") return <Skeleton className="h-32" />
    if (status !== "ready") {
        return (
            <Notice tone="danger" title="분석을 불러오지 못했어요">
                <p>{status === "denied" ? "지금은 볼 수 없어요." : weightErrorText(error)}</p>
                <Button className="mt-2" onClick={reload}>
                    다시 불러오기
                </Button>
            </Notice>
        )
    }
    return (
        <>
            <AnalyticsFigures data={data} />
            {data.byEquipment.length > 0 && <ByEquipment accountId={accountId} rows={data.byEquipment} />}
        </>
    )
}

/** The analysis knows machines by id only. Their names come from the member's own list; without it the figures still show. */
function ByEquipment({ accountId, rows }: { accountId: string; rows: readonly EquipmentError[] }) {
    const machines = useAccountResource(accountId, weightApi.myEquipment)
    const names = namesOf(
        rows.map((row) => row.equipmentId),
        new Map((machines.data ?? []).map((machine) => [machine.id, equipmentName(machine)])),
        "장비",
    )
    return (
        <div>
            <h3 className="text-body font-bold text-ink">장비별 평균 차이</h3>
            {machines.loading ? (
                <Skeleton className="mt-2 h-16" />
            ) : (
                <ul className="mt-1 flex flex-col divide-y divide-hairline text-body-sm">
                    {rows.map((row) => (
                        <li key={row.equipmentId} className="flex items-baseline justify-between gap-3 py-2">
                            <span className="min-w-0 break-words text-ink">{names.get(row.equipmentId)}</span>
                            <span className="shrink-0 text-ink-2 tabular-nums">
                                {row.meanAbsoluteErrorKg === null ? "비교할 기록 없음" : formatKg(row.meanAbsoluteErrorKg)} · {row.count}건
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

export function AnalyticsFigures({ data }: { data: Analytics }) {
    if (data.count === 0) return <p className="text-body-sm text-ink-2">아직 모은 결과가 없어요. 추천을 쓰고 결과를 남기면 여기에 보여요.</p>
    const figures = [
        [DECISION_LABEL.ACCEPTED, data.adopted],
        [DECISION_LABEL.MODIFIED, data.modified],
        [DECISION_LABEL.REJECTED, data.rejected],
        ["목표 달성", data.targetMet],
        ["가벼웠음", data.tooLight],
        ["무거웠음", data.tooHeavy],
    ] as const
    return (
        <div className="flex flex-col gap-3">
            <p className="text-body-sm text-ink-2 tabular-nums">결과를 남긴 추천 {data.count}건 기준이에요.</p>
            <dl className="grid grid-cols-3 gap-2 text-center">
                {figures.map(([label, value]) => (
                    <div key={label} className="flex flex-col rounded-control bg-surface px-1 py-2">
                        <dt className="text-caption text-ink-2">{label}</dt>
                        <dd className="text-body font-bold text-ink tabular-nums">{value}건</dd>
                    </div>
                ))}
            </dl>
            <p className="text-body-sm text-ink tabular-nums">
                {[
                    `실패 ${data.failures}건`,
                    data.meanAbsoluteErrorKg === null ? null : `추천과 실제 무게의 평균 차이 ${formatKg(data.meanAbsoluteErrorKg)}`,
                ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
        </div>
    )
}
