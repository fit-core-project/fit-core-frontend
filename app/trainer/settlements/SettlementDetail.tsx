"use client"

import { ArrowLeft } from "lucide-react"
import type { RefObject } from "react"
import type { PtRole } from "@/app/pt-calendar/contract"
import { PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import { Button, ButtonLink, Notice, Skeleton, Surface, Tag } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import { Facts, type Identify } from "./identity"
import type { Settlement } from "./settlementContract"
import type { SettlementState, SettlementStore } from "./settlementStore"
import { cannotComplete, CLOSED_LINK, lessonLabel, NO_SESSIONS_LEFT, RECORD_AS, resultLabel, STATE_LABEL } from "./settlementText"

type DetailProps = {
    className?: string
    headingRef: RefObject<HTMLHeadingElement | null>
    state: SettlementState
    store: SettlementStore
    role: PtRole
    identify: Identify
}

export function SettlementDetail({ className, headingRef, state, store, role, identify }: DetailProps) {
    const { detail } = state
    const settlement = detail?.settlement ?? null
    return (
        <section aria-labelledby="settlement-detail" className={cx("flex min-w-0 flex-col gap-6", className)}>
            {detail && (
                <a href="#" className="-ml-2 inline-flex min-h-11 items-center gap-1.5 self-start rounded-control px-2 text-body-sm font-bold text-ink hover:bg-surface min-[56rem]:hidden">
                    <ArrowLeft className="size-4" aria-hidden />
                    연결 목록으로
                </a>
            )}
            <h2 id="settlement-detail" ref={headingRef} tabIndex={-1} className="text-title font-bold break-words text-ink outline-none">
                {settlement ? identify(settlement).name : detail ? "연결 내역" : "연결을 골라 주세요"}
            </h2>
            {!detail ? (
                <p className="text-body-sm text-ink-2">목록에서 연결을 고르면 남은 횟수와 지난 수업을 볼 수 있어요.</p>
            ) : settlement ? (
                <Loaded settlement={settlement} state={state} store={store} role={role} identify={identify} />
            ) : detail.closed ? (
                <Notice tone="danger" title={CLOSED_LINK[detail.closed].title}>
                    <p>{CLOSED_LINK[detail.closed].body}</p>
                    {detail.closed === "changed" && <ButtonLink href={PT_CALENDAR_PATH} prefetch={false} className="mt-3">PT 캘린더로 가기</ButtonLink>}
                </Notice>
            ) : detail.error ? (
                <Notice tone="danger" title="연결 내역을 불러오지 못했어요">
                    <p>{detail.error} 확인되지 않은 횟수는 보여 주지 않아요.</p>
                    <Button className="mt-2" disabled={state.busy} onClick={store.reload}>다시 불러오기</Button>
                </Notice>
            ) : (
                <div className="flex flex-col gap-3" aria-busy="true">
                    <span className="sr-only">연결 내역을 불러오는 중…</span>
                    <Skeleton className="h-24" />
                    <Skeleton className="h-40" />
                </div>
            )}
        </section>
    )
}

type LoadedProps = Omit<DetailProps, "className" | "headingRef"> & { settlement: Settlement }

function Loaded({ settlement, state, store, role, identify }: LoadedProps) {
    const { registered, remaining, completed, deducted } = settlement
    const { number, period } = identify(settlement)
    return (
        <>
            <div className="flex flex-col gap-2">
                <Facts items={[["상태", STATE_LABEL[settlement.state]], ...period(settlement), ["연결번호", number]]} />
                {settlement.state === "ENDED" && (
                    <p className="text-caption text-ink-2">비활성으로 바뀐 뒤 종료된 연결은 비활성으로 바뀐 때를 보여 줘요.</p>
                )}
            </div>
            <Unprocessed settlement={settlement} state={state} store={store} canWrite={role === "TRAINER"} />
            <Surface className="flex flex-col gap-4">
                <h3 className="text-body font-bold text-ink">남은 횟수</h3>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-4 min-[30rem]:grid-cols-4">
                    <Figure label="남음" value={remaining === null ? "미등록" : `${remaining}회`} />
                    <Figure label="등록" value={registered === null ? "미등록" : `${registered}회`} />
                    <Figure label="완료" value={`${completed}회`} />
                    <Figure label="차감" value={`${deducted}회`} />
                </dl>
                <p className="text-caption text-ink-2">
                    {remaining === null ? "이 연결에는 PT 횟수를 등록한 적이 없어요." : "불참한 수업과 횟수를 처음 등록하기 전에 끝난 수업은 차감하지 않아요."}
                </p>
            </Surface>
            <PastLessons state={state} store={store} />
        </>
    )
}

function Figure({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex min-w-0 flex-col">
            <dt className="text-caption text-ink-2">{label}</dt>
            <dd className="text-title-sm font-bold text-ink tabular-nums">{value}</dd>
        </div>
    )
}

/** The buttons come from this list alone. A past lesson without a result is no proof that one can still be recorded. */
function Unprocessed({ settlement, state, store, canWrite }: { settlement: Settlement; state: SettlementState; store: SettlementStore; canWrite: boolean }) {
    const { unprocessed, unprocessedCount } = settlement
    if (unprocessedCount === 0) return null
    const isLocked = state.busy || state.unresolved !== null
    const isEmpty = cannotComplete(settlement)
    return (
        <Surface tone="sunken" className="flex flex-col gap-3">
            <h3 className="text-body font-bold text-ink tabular-nums">
                {canWrite ? "결과를 기록할 수업" : "트레이너가 결과를 기록할 수업"} {unprocessedCount}건
            </h3>
            {canWrite && isEmpty && <p id="settlement-empty" className="text-body-sm text-ink">{NO_SESSIONS_LEFT}</p>}
            <ul className="flex flex-col divide-y divide-rail">
                {unprocessed.map((lesson) => {
                    const label = lessonLabel(lesson)
                    return (
                        <li key={lesson.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                            <span className="min-w-0 flex-1 basis-56 text-body-sm font-bold text-ink tabular-nums">{label}</span>
                            {canWrite && (
                                <span className="flex gap-2">
                                    <Button disabled={isLocked} aria-label={`${label} ${RECORD_AS.NO_SHOW}`} onClick={() => store.ask(lesson.id, "NO_SHOW")}>
                                        불참
                                    </Button>
                                    <Button
                                        variant="primary"
                                        disabled={isLocked || isEmpty}
                                        aria-label={`${label} ${RECORD_AS.COMPLETED}`}
                                        aria-describedby={isEmpty ? "settlement-empty" : undefined}
                                        onClick={() => store.ask(lesson.id, "COMPLETED")}
                                    >
                                        완료
                                    </Button>
                                </span>
                            )}
                        </li>
                    )
                })}
            </ul>
            {unprocessedCount > unprocessed.length && (
                <p className="text-caption text-ink-2 tabular-nums">
                    전체 {unprocessedCount}건 중 최근 {unprocessed.length}건이에요. {canWrite ? "기록하면 이전 수업이 이어서 보여요." : "나머지는 지난 수업에서 볼 수 있어요."}
                </p>
            )}
        </Surface>
    )
}

function PastLessons({ state: { lessons, busy }, store }: { state: SettlementState; store: SettlementStore }) {
    const { items, nextPage, hasNext, loading, error } = lessons
    return (
        <section aria-labelledby="settlement-lessons" className="flex flex-col gap-3">
            <h3 id="settlement-lessons" className="text-body font-bold text-ink">지난 수업</h3>
            {nextPage === 0 && !error && (
                <div aria-busy="true">
                    <span className="sr-only">지난 수업을 불러오는 중…</span>
                    <Skeleton className="h-28" />
                </div>
            )}
            {nextPage > 0 && items.length === 0 && !hasNext && (
                <p className="text-body-sm text-ink-2">지난 수업이 없어요. 취소하거나 거절한 예약은 여기에 나오지 않아요.</p>
            )}
            {items.length > 0 && (
                <ul className="flex flex-col divide-y divide-hairline border-y border-hairline">
                    {items.map((item) => (
                        <li key={item.lesson.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3">
                            <span className="min-w-0 text-body-sm text-ink tabular-nums">{lessonLabel(item.lesson)}</span>
                            <Tag>{resultLabel(item)}</Tag>
                        </li>
                    ))}
                </ul>
            )}
            {error && (
                <Notice tone="danger" title="지난 수업을 불러오지 못했어요">
                    <p>{error}</p>
                    <Button className="mt-2" disabled={busy} onClick={store.moreLessons}>다시 불러오기</Button>
                </Notice>
            )}
            {nextPage > 0 && hasNext && !error && (
                <Button className="self-start" loading={loading} disabled={busy} onClick={store.moreLessons}>이전 수업 더 보기</Button>
            )}
        </section>
    )
}
