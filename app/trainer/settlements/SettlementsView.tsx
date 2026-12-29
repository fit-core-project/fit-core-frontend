"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { PtRole } from "@/app/pt-calendar/contract"
import { Button, Notice } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import { ConfirmSheet } from "../shared"
import { Facts, identifier, type Identify, rowId } from "./identity"
import { SettlementDetail } from "./SettlementDetail"
import { SettlementList } from "./SettlementList"
import { createSettlementStore, type SettlementNotice, type SettlementState, type SettlementStore } from "./settlementStore"
import { lessonLabel, linkIdOfHash, outcomeNotes, RECORD_AS, STATE_LABEL } from "./settlementText"

function subscribeHash(onChange: () => void): () => void {
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
}

export function SettlementsView({ accountId, role, onRecheck }: { accountId: string; role: PtRole; onRecheck: () => void }) {
    const [store] = useState(() => createSettlementStore(accountId, role))
    const state = useSyncExternalStore(store.subscribe, store.getState, store.getState)
    const linkId = linkIdOfHash(useSyncExternalStore(subscribeHash, () => window.location.hash, () => ""))
    const heading = useRef<HTMLHeadingElement>(null)
    const shown = useRef<string | null | undefined>(undefined)

    useEffect(() => store.start(), [store])
    useEffect(() => store.open(linkId), [store, linkId])
    // Focus follows the address into the link and back to its row. A page that opens with a link in it leaves focus alone.
    useEffect(() => {
        const before = shown.current
        shown.current = linkId
        if (before === undefined || before === linkId) return
        if (linkId) heading.current?.focus()
        else if (before) document.getElementById(rowId(before))?.focus()
    }, [linkId])

    if (state.closed) return <Closed closed={state.closed} onRecheck={onRecheck} />

    const identify = identifier(role, state)
    const canWrite = role === "TRAINER"
    return (
        <div className="flex flex-col gap-5">
            {canWrite && <ConfirmOutcome state={state} store={store} identify={identify} />}
            <ResultNotice notice={state.notice} identify={identify} />
            {canWrite && <UnresolvedNotice state={state} store={store} identify={identify} />}
            <div className="grid items-start gap-7 min-[56rem]:grid-cols-[minmax(19rem,24rem)_minmax(0,1fr)] min-[56rem]:gap-10">
                {/* On a phone the open link takes the place of the list; the back button returns to it. */}
                <SettlementList className={cx(linkId && "max-[56rem]:hidden")} state={state} store={store} role={role} identify={identify} />
                <SettlementDetail
                    className={cx(!linkId && "max-[56rem]:hidden")}
                    headingRef={heading}
                    state={state}
                    store={store}
                    role={role}
                    identify={identify}
                />
            </div>
        </div>
    )
}

function Closed({ closed, onRecheck }: { closed: NonNullable<SettlementState["closed"]>; onRecheck: () => void }) {
    return (
        <Notice tone="danger" title="PT 정산을 닫았어요">
            <p>{closed.text}</p>
            {closed.reason === "switched" ? (
                <Button className="mt-3" onClick={() => window.location.reload()}>새로고침</Button>
            ) : (
                <Button className="mt-3" onClick={onRecheck}>다시 확인</Button>
            )}
        </Notice>
    )
}

/** Takes focus: the button that led here is gone. Rendered after the sheet, because focus cannot leave an open dialog. */
function ResultNotice({ notice, identify }: { notice: SettlementNotice | null; identify: Identify }) {
    const ref = useRef<HTMLDivElement>(null)
    useEffect(() => {
        if (notice) ref.current?.focus()
    }, [notice])
    if (!notice) return null
    const about = notice.about && identify(notice.about)
    return (
        <div ref={ref} tabIndex={-1} className="outline-none">
            <Notice tone={notice.tone} title={about ? `${about.name}, 연결번호 ${about.number}` : undefined}>{notice.text}</Notice>
        </div>
    )
}

type ActionProps = { state: SettlementState; store: SettlementStore; identify: Identify }

/** Stays above both columns, whichever link is open: no other result can be recorded before this one is settled. */
function UnresolvedNotice({ state: { unresolved, busy }, store, identify }: ActionProps) {
    if (!unresolved) return null
    const { write, unsaved } = unresolved
    const { name, number } = identify(write)
    return (
        <Notice title={unsaved ? "아직 기록하지 않은 요청이 있어요" : "결과를 확인할 요청이 있어요"}>
            <p>{name}, 연결번호 {number}</p>
            <p className="tabular-nums">{lessonLabel(write.lesson)} 수업을 {RECORD_AS[write.body.outcome]}</p>
            <p className="mt-1">같은 요청을 다시 보내므로 두 번 기록되지 않아요. 마칠 때까지 다른 결과는 기록할 수 없어요.</p>
            <div className="mt-3 flex flex-wrap gap-2">
                <Button loading={busy} onClick={() => void store.resolve()}>{unsaved ? "같은 요청 다시 보내기" : "같은 요청으로 결과 확인"}</Button>
                {unsaved && <Button variant="ghost" disabled={busy} onClick={store.giveUp}>기록하지 않기</Button>}
            </div>
        </Notice>
    )
}

/** The last look before something that cannot be corrected, so it names the link and lesson in full. */
function ConfirmOutcome({ state: { confirm, busy }, store, identify }: ActionProps) {
    const identity = confirm && identify(confirm.settlement)
    return (
        <ConfirmSheet
            open={confirm !== null}
            title={confirm ? `${RECORD_AS[confirm.outcome]}할까요?` : ""}
            description="회원, 연결번호와 수업 일시가 맞는지 확인해 주세요."
            confirmLabel={confirm ? RECORD_AS[confirm.outcome] : ""}
            busy={busy}
            onConfirm={() => void store.confirm()}
            onClose={store.cancel}
        >
            {confirm && identity && (
                <>
                    <Facts
                        items={[
                            ["회원", `${identity.name} (${STATE_LABEL[confirm.settlement.state]})`],
                            ["연결번호", identity.number],
                            ["수업 일시", lessonLabel(confirm.lesson)],
                            ...identity.period(confirm.settlement),
                        ]}
                    />
                    <ul className="mt-4 flex list-disc flex-col gap-1.5 border-t border-hairline pl-5 pt-4 text-body-sm text-ink">
                        {outcomeNotes(confirm.outcome, confirm.settlement.remaining).map((note) => <li key={note}>{note}</li>)}
                    </ul>
                </>
            )}
        </ConfirmSheet>
    )
}
