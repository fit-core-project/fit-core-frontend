"use client"

import type { PtRole } from "@/app/pt-calendar/contract"
import { Button, EmptyState, Notice, Section, Skeleton, Tag } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import { RefreshButton } from "../shared"
import { Facts, type Identify, rowId } from "./identity"
import type { Settlement } from "./settlementContract"
import type { SettlementState, SettlementStore } from "./settlementStore"
import { linkHref, STATE_LABEL } from "./settlementText"

export function SettlementList({
    className,
    state,
    store,
    role,
    identify,
}: {
    className?: string
    state: SettlementState
    store: SettlementStore
    role: PtRole
    identify: Identify
}) {
    const { links, partners, namesFailed, detail, busy } = state
    const hasHiddenName = partners !== null && links.items.some(({ applicationId }) => !partners.get(applicationId)?.alias)
    return (
        <Section className={className} title="비활성·종료된 연결" action={<RefreshButton resource={{ loading: links.loading, reload: store.reload }} label="PT 정산" />}>
            {namesFailed && (
                <Notice title="이름을 불러오지 못했어요">시작·종료 일시와 연결번호로 확인해 주세요. 새로고침하면 다시 불러와요.</Notice>
            )}
            {links.nextPage === 0 && !links.error && (
                <div className="flex flex-col gap-2" aria-busy="true">
                    <span className="sr-only">연결을 불러오는 중…</span>
                    <Skeleton className="h-32" />
                    <Skeleton className="h-32" />
                </div>
            )}
            {links.nextPage > 0 && links.items.length === 0 && !links.hasNext && (
                <EmptyState title="정산할 연결이 없어요" body="연결이 비활성으로 바뀌거나 종료되면 지난 수업과 남은 횟수가 여기에 남아요." />
            )}
            {links.items.length > 0 && (
                <ul className="flex flex-col divide-y divide-hairline overflow-hidden rounded-panel border border-hairline">
                    {links.items.map((settlement) => (
                        <LinkRow key={settlement.linkId} settlement={settlement} role={role} identify={identify} isOpen={detail?.linkId === settlement.linkId} />
                    ))}
                </ul>
            )}
            {hasHiddenName && (
                <p className="text-caption text-ink-2">
                    끝난 연결은 이름이 보이지 않을 수 있어요. 시작·종료 일시와 연결번호로 확인해 주세요.
                </p>
            )}
            {links.error && (
                <Notice tone="danger" title="연결을 불러오지 못했어요">
                    <p>{links.error}</p>
                    <Button className="mt-2" disabled={busy} onClick={links.nextPage === 0 ? store.reload : store.moreLinks}>다시 불러오기</Button>
                </Notice>
            )}
            {links.nextPage > 0 && links.hasNext && !links.error && (
                <Button loading={links.loading} disabled={busy} onClick={store.moreLinks}>이전 연결 더 보기</Button>
            )}
        </Section>
    )
}

/** A plain anchor, not a router link: the browser then keeps the back button and fires hashchange without a page load. */
function LinkRow({ settlement, role, identify, isOpen }: { settlement: Settlement; role: PtRole; identify: Identify; isOpen: boolean }) {
    const { linkId, state, remaining, unprocessedCount } = settlement
    const { name, number, period } = identify(settlement)
    return (
        <li>
            <a
                id={rowId(linkId)}
                href={linkHref(linkId)}
                aria-current={isOpen ? "true" : undefined}
                // The panel clips a ring outside the row, and the app's own focus rule is unlayered, so only "!" moves it inside.
                className={cx(
                    "flex flex-col gap-2.5 px-4 py-4 transition-colors duration-150 focus-visible:-outline-offset-4!",
                    isOpen ? "bg-tint" : "bg-ground hover:bg-surface active:bg-hairline",
                )}
            >
                <span className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 text-body font-bold break-words text-ink">{name}</span>
                    <Tag className="border border-hairline">{STATE_LABEL[state]}</Tag>
                    {unprocessedCount > 0 && (
                        <Tag tone={role === "TRAINER" ? "danger" : "neutral"} className="tabular-nums">결과 미입력 {unprocessedCount}건</Tag>
                    )}
                </span>
                <Facts items={[...period(settlement), ["연결번호", number], ["남은 횟수", remaining === null ? "미등록" : `${remaining}회`]]} />
            </a>
        </li>
    )
}
