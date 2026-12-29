"use client"

import { requestedCareLink, careHref } from "@/lib/careNavigation"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { TrainerLink } from "@/app/trainer/contract"
import { trainerErrorMessage } from "@/app/trainer/errors"
import { linkLabels } from "@/app/trainer/linkLabels"
import { searchable } from "@/app/trainer/members/membersModel"
import { SignInAgain } from "@/app/trainer/members/SignInAgain"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { GateMessage } from "@/app/trainer/TrainerClient"
import { isSettlementsEnabled, SETTLEMENTS_PATH } from "@/app/trainer/settlements/flag"
import { TrainerTabs } from "@/app/trainer/TrainerTabs"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, ButtonLink, EmptyState, Notice, TextField, ToggleChip } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import type { PtRole } from "./contract"
import { lostMessage } from "./errors"
import { PT_CALENDAR_PATH } from "./flag"
import { PtCalendar } from "./PtCalendar"
import ptApi, { type PtAccount } from "./ptApi"
import { ScheduleBoard } from "./ScheduleBoard"

export { linkLabels }

/** A frozen tab can miss that the login changed and come back without focus, so becoming visible counts as well. */
function subscribeLogin(onChange: () => void): () => void {
    const unsubscribe = subscribeAccount(onChange)
    document.addEventListener("visibilitychange", onChange)
    return () => {
        unsubscribe()
        document.removeEventListener("visibilitychange", onChange)
    }
}

/** Raised whenever the tab is left or entered. */
let turn = 0
const readTurn = () => turn

function subscribeTurn(onChange: () => void): () => void {
    const onTurn = () => {
        turn += 1
        onChange()
    }
    document.addEventListener("visibilitychange", onTurn)
    return () => document.removeEventListener("visibilitychange", onTurn)
}

/** `turn` is when it was asked for. Whatever was asked before the tab was left or entered needs a new answer first. */
async function loadAccount(accountId: string): Promise<PtAccount & { turn: number }> {
    const asked = turn
    return { ...(await ptApi.account(accountId)), turn: asked }
}

export default function PtCalendarClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeLogin, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeLogin, isDemoMode, () => false)
    const [visit, setVisit] = useState(0)

    // The back/forward cache would bring an old calendar back. Remounting on the way in drops all of it.
    useEffect(() => {
        const onPageHide = (event: PageTransitionEvent) => {
            if (event.persisted) setVisit((v) => v + 1)
        }
        window.addEventListener("pagehide", onPageHide)
        return () => window.removeEventListener("pagehide", onPageHide)
    }, [])

    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    return (
        <main className="page-width page-body">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                <h1 className="page-title">PT 캘린더</h1>
                {/* The routine schedule stays there. PT appointments are separate from it. */}
                <ButtonLink href="/coaching" variant="ghost">
                    코칭으로 가기
                </ButtonLink>
            </div>
            {gate === "ready" && session ? (
                <PtHome key={`${session.accountId}:${visit}`} accountId={session.accountId} />
            ) : gate === "login" ? (
                <EmptyState
                    title="로그인이 필요해요"
                    body="로그인하면 연결된 상대와 잡은 PT 일정을 볼 수 있어요."
                    action={
                        <ButtonLink href={buildLoginUrl(PT_CALENDAR_PATH)} variant="primary">
                            로그인하기
                        </ButtonLink>
                    }
                />
            ) : gate === "demo" ? (
                <SignInAgain returnPath={PT_CALENDAR_PATH} />
            ) : (
                <GateMessage gate={gate} />
            )}
        </main>
    )
}

/** Lost access drops the role, the links and the calendar. They are asked for again only when the user does so. */
function PtHome({ accountId }: { accountId: string }) {
    const [lost, setLost] = useState<string | null>(null)

    if (lost !== null) {
        return (
            <div role="alert">
                <Notice tone="danger" title="PT 캘린더를 닫았어요">
                    <p>{lost}</p>
                    <Button className="mt-3" onClick={() => setLost(null)}>
                        다시 확인
                    </Button>
                </Notice>
            </div>
        )
    }
    return <PtAccountGate accountId={accountId} onLost={setLost} />
}

function PtAccountGate({ accountId, onLost }: { accountId: string; onLost: (message: string) => void }) {
    const onForbidden = useCallback(() => onLost(lostMessage("forbidden")), [onLost])
    const { data, error, loading, reload } = useAccountResource(accountId, loadAccount, onForbidden)
    const latestTurn = useSyncExternalStore(subscribeTurn, readTurn, () => 0)
    /** Also after a failed check, which leaves the old answer in place. */
    const covered = data !== null && data.turn !== latestTurn

    // The link may have ended while the tab was in the background. Nothing of it returns before this was answered.
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === "visible") reload()
        }
        document.addEventListener("visibilitychange", onVisible)
        return () => document.removeEventListener("visibilitychange", onVisible)
    }, [reload])

    return (
        <div className="page-stack">
            {data?.role === "TRAINER" && <TrainerTabs current="schedule" />}
            {data && !covered && isSettlementsEnabled() && (
                <ButtonLink href={SETTLEMENTS_PATH} className="self-start" variant="secondary">
                    비활성·종료한 연결의 지난 수업과 잔여 횟수
                </ButtonLink>
            )}
            {error && (
                <div role="alert">
                    <Notice tone="danger" title="연결을 확인하지 못했어요">
                        <p>{trainerErrorMessage("load", error)}</p>
                        <Button className="mt-2" onClick={reload}>
                            연결 다시 확인
                        </Button>
                    </Notice>
                </div>
            )}
            {data === null ? (
                !error && <GateMessage gate="loading" />
            ) : data.role === "ADMIN" ? (
                <EmptyState title="관리자 계정이에요" body="PT 일정은 연결된 트레이너와 회원만 볼 수 있어요." />
            ) : (
                <PtLinks key={data.role} accountId={accountId} role={data.role} links={data.links} covered={covered} loading={loading} onLost={onLost} />
            )}
        </div>
    )
}

/** From here on a row of names is slower to read than to search. */
const SEARCH_FROM = 9

function PtLinks({
    accountId,
    role,
    links,
    covered,
    loading,
    onLost,
}: {
    accountId: string
    role: PtRole
    links: TrainerLink[]
    /** `links` are from before the tab was left, so no name may be shown. */
    covered: boolean
    loading: boolean
    onLost: (message: string) => void
}) {
    // Only a single link is opened without asking, and only on arrival: the calendar never jumps to another person.
    const [linkId, setLinkId] = useState(() => (role === "TRAINER" ? requestedCareLink() : null) ?? (links.length === 1 ? links[0].linkId : null))
    /** Everybody's week. Whoever comes from one member's records wants that member first. */
    const [board, setBoard] = useState(() => role === "TRAINER" && requestedCareLink() === null)
    /** Lessons changed in the one place, so the other one reads them again. */
    const [boardRevision, setBoardRevision] = useState(0)
    const [calendarRevision, setCalendarRevision] = useState(0)
    const detail = useRef<HTMLDivElement>(null)
    const labels = linkLabels(links)
    const partner = role === "TRAINER" ? "회원" : "트레이너"
    const partnerToPick = role === "TRAINER" ? "회원을" : "트레이너를"
    const label = linkId === null ? undefined : labels.get(linkId)
    /** A link that was approved again is another link, also if the server reused its id. */
    const since = links.find((item) => item.linkId === linkId)?.createdAt

    return (
        <>
            {role === "TRAINER" && links.length > 0 && !board && (
                <Button variant="secondary" className="self-start" onClick={() => setBoard(true)}>
                    전체 회원 일정 보기
                </Button>
            )}
            {board && links.length > 0 && (
                <ScheduleBoard
                    accountId={accountId}
                    covered={covered}
                    revision={boardRevision}
                    onPick={(picked) => {
                        setLinkId(picked)
                        detail.current?.scrollIntoView({ block: "start" })
                        detail.current?.focus({ preventScroll: true })
                    }}
                    onChanged={() => setCalendarRevision((current) => current + 1)}
                />
            )}
            <div ref={detail} tabIndex={-1} className="page-stack scroll-mt-5 outline-none">
                {links.length > 0 && !covered && <LinkChips links={links} labels={labels} partner={partner} selected={linkId} onSelect={setLinkId} />}
                {!covered && role === "TRAINER" && linkId && label !== undefined && (
                    <ButtonLink href={careHref(linkId)} variant="ghost">회원 기록으로 돌아가기</ButtonLink>
                )}
                {linkId !== null && label !== undefined ? (
                    <PtCalendar
                        key={`${linkId}:${since}`}
                        accountId={accountId}
                        linkId={linkId}
                        role={role}
                        partnerName={covered ? "PT 일정" : `${label} ${partner}`}
                        covered={covered}
                        revision={calendarRevision}
                        onChanged={() => setBoardRevision((current) => current + 1)}
                        onLost={onLost}
                    />
                ) : covered ? (
                    loading && <GateMessage gate="loading" />
                ) : linkId !== null ? (
                    <EmptyState
                        title="이 연결은 끝났어요"
                        body={links.length > 0 ? `다른 ${partnerToPick} 골라 주세요.` : isSettlementsEnabled() ? "지난 수업은 PT 정산에서 확인하세요." : "연결이 끝나면 지난 일정도 볼 수 없어요."}
                    />
                ) : links.length > 0 ? (
                    <p className="text-body-sm text-ink-2">일정을 볼 {partnerToPick} 고르세요.</p>
                ) : (
                    <EmptyState
                        title={role === "TRAINER" ? "아직 연결된 회원이 없어요" : "아직 연결된 트레이너가 없어요"}
                        body="회원 신청이 승인되면 여기에서 PT 일정을 잡을 수 있어요."
                        action={<ButtonLink href="/trainer/members">{role === "TRAINER" ? "회원 관리" : "회원 신청"}</ButtonLink>}
                    />
                )}
            </div>
        </>
    )
}

/** Everybody at once while they fit, and a search as soon as they do not. */
function LinkChips({
    links,
    labels,
    partner,
    selected,
    onSelect,
}: {
    links: TrainerLink[]
    labels: ReadonlyMap<string, string>
    partner: string
    selected: string | null
    onSelect: (linkId: string) => void
}) {
    const [query, setQuery] = useState("")
    const searching = links.length >= SEARCH_FROM
    // The one on screen always keeps its chip, so that it is clear whose calendar this is.
    const shown = links.filter(({ linkId }) => !searching || linkId === selected || searchable(labels.get(linkId) ?? "").includes(searchable(query)))
    return (
        <div className="flex flex-col gap-3">
            {searching && (
                <div className="sm:max-w-md">
                    <TextField
                        type="search"
                        label={`${partner} 찾기`}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        maxLength={100}
                        autoComplete="off"
                        enterKeyHint="search"
                    />
                </div>
            )}
            <div role="group" aria-label={`${partner} 고르기`} className="flex flex-wrap gap-2">
                {shown.map(({ linkId }) => (
                    <ToggleChip key={linkId} pressed={linkId === selected} onClick={() => onSelect(linkId)}>
                        {labels.get(linkId)}
                    </ToggleChip>
                ))}
            </div>
        </div>
    )
}
