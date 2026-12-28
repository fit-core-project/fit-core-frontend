"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Button, Notice, Skeleton, Surface, Tag } from "@/components/ui"
import type { Summary } from "./ptSessionContract"
import { createPtSessionStore, type PtRole, type PtSessionState, type PtSessionStore } from "./ptSessionStore"
import { lessonCount, lessonLabel, sessionAlerts } from "./ptSessionText"

export interface PtSessionProps {
    linkId: string
    /** Changes with the signed-in account. Only used to reset the panel; never sent. */
    actorKey: string
    role: "TRAINER" | "MEMBER"
    onAccessLost?: () => void
    /** Any value that changes when the host learned something newer. The figures are then read again. Never sent. */
    revision?: unknown
}

/** Remounting on a new actor, link or role drops the previous one's data and pending answers. */
export const resetKey = ({ actorKey, linkId, role }: PtSessionProps): string => JSON.stringify([actorKey, linkId, role])

export function usePtSession(
    linkId: string,
    role: PtRole,
    onAccessLost?: () => void,
    revision?: unknown,
): { store: PtSessionStore; state: PtSessionState } {
    const [store] = useState(() => createPtSessionStore(linkId, role))
    const state = useSyncExternalStore(store.subscribe, store.getState, store.getState)
    const accessLost = useRef(onAccessLost)
    const known = useRef(revision)

    useEffect(() => {
        accessLost.current = onAccessLost
    }, [onAccessLost])
    useEffect(() => store.start(() => accessLost.current?.()), [store])
    useEffect(() => {
        if (revision === undefined || revision === known.current) return
        // The host's first answer belongs to the same moment as the read that just started here.
        const first = known.current === undefined
        known.current = revision
        if (!first) store.revalidate()
    }, [store, revision])

    return { store, state }
}

/** Everything that can be on screen instead of the numbers. No case shows an old or estimated number. */
export function SummaryGate({ state, reload, children }: { state: PtSessionState; reload: () => void; children: (summary: Summary) => ReactNode }) {
    if (state.summary) return children(state.summary)
    if (state.status === "error") {
        return (
            <Notice tone="danger" title="수업 횟수를 불러오지 못했어요">
                <p>{state.loadError} 확인되지 않은 횟수는 보여 주지 않아요.</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }
    if (state.status === "lost") {
        return (
            <Notice tone="danger" title="수업 내역을 볼 수 없어요">
                <p>연결이나 동의가 끝났거나 이용 권한이 바뀌었을 수 있어요.</p>
                <Button className="mt-2" onClick={reload}>다시 확인</Button>
            </Notice>
        )
    }
    if (state.status === "switched") {
        return <Notice tone="danger" title="로그인한 계정이 바뀌었어요">다른 탭에서 계정이 바뀌었거나 로그아웃됐어요. 화면을 새로고침해 주세요.</Notice>
    }
    return (
        <div aria-busy="true">
            <span className="sr-only">수업 횟수를 불러오는 중…</span>
            <Skeleton className="h-40 rounded-panel" />
        </div>
    )
}

export function SessionAlerts({ summary }: { summary: Summary }) {
    const alerts = sessionAlerts(summary)
    if (alerts.length === 0) return null
    return (
        <ul aria-label="확인할 내용" className="flex flex-wrap gap-2">
            {alerts.map((alert) => (
                <li key={alert} className="rounded-lg bg-tint px-2 py-1 text-body-sm font-bold text-ink tabular-nums">
                    {alert}
                </li>
            ))}
        </ul>
    )
}

function Figures({ items }: { items: [label: string, value: string][] }) {
    return (
        <dl className={`grid gap-2 text-center ${items.length === 3 ? "grid-cols-3" : "grid-cols-2 min-[360px]:grid-cols-4"}`}>
            {items.map(([label, value]) => (
                <div key={label} className="flex min-w-0 flex-col">
                    <dt className="text-caption text-ink-2">{label}</dt>
                    <dd className="text-body font-bold text-ink tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

/** The server's figures as they are: nothing here is added up or derived. */
export function SummaryFigures({ summary }: { summary: Summary }) {
    const next = summary.nextAppointment
    return (
        <Surface className="flex flex-col gap-4">
            <Figures
                items={[
                    ["이번 주 확정", `${summary.weekConfirmed}건`],
                    ["이번 주 대기", `${summary.weekPending}건`],
                    ["앞으로 확정", `${summary.futureConfirmed}건`],
                ]}
            />
            <p className="flex flex-wrap items-center gap-2 text-body-sm text-ink">
                <span className="font-bold">다음 예약</span>
                {next ? (
                    <>
                        <span className="tabular-nums">{lessonLabel(next)}</span>
                        <Tag>{next.status === "CONFIRMED" ? "확정" : "회원 확인 대기"}</Tag>
                    </>
                ) : (
                    <span>없음</span>
                )}
            </p>
            <div className="border-t border-hairline pt-4">
                <Figures
                    items={[
                        ["잔여", lessonCount(summary.remaining)],
                        ["등록", lessonCount(summary.registered)],
                        ["완료", lessonCount(summary.completed)],
                        ["차감", lessonCount(summary.deducted)],
                    ]}
                />
            </div>
            <p className="text-caption text-ink-2">이번 주는 한국 시간 월요일부터 일요일까지예요. 예약과 불참은 차감하지 않아요.</p>
        </Surface>
    )
}
