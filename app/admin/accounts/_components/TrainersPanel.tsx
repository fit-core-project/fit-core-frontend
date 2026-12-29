"use client"

import { useCallback, useState } from "react"
import { InvitationIssuer } from "@/app/trainer/invitations/InvitationIssuer"
import { Button, EmptyState, Tag } from "@/components/ui"
import { useSignedIn } from "@/hooks/useLogin"
import { useAccess, useBackToClose, useFocusTarget, useRemote } from "../_lib/accessSession"
import type { AccountSummary, PageResult } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import { ACCOUNT_STATUS_LABEL, TRAINER_STATUS_LABEL, accountName, labelOf } from "../_lib/trainerAdminModel"
import AccountDetail from "./AccountDetail"
import { CapacityTag } from "./CapacitySection"
import { CreditTag } from "./CreditSection"
import { RemoteSection } from "./parts"

/** One grid for the headings and every row, so the columns line up from 64rem on. Below that a row is a stack. */
const GRID = "lg:grid lg:items-center lg:gap-4"
const COLUMNS = `${GRID} lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto]`
const COLUMNS_WITH_CREDITS = `${GRID} lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_auto]`

/** Every trainer with how many members they may have and, for the owner, how many AI credits they have. */
export default function TrainersPanel() {
    const { access } = useAccess()
    const [page, setPage] = useState(0)
    const [opened, setOpened] = useState<AccountSummary | null>(null)
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.searchAccounts({ role: "TRAINER", page }, signal), [page])
    const { remote, reload } = useRemote(load)
    const [headingRef, focusHeading] = useFocusTarget<HTMLHeadingElement>()

    // Capacity and credits belong to the rows, which load them again when the list comes back.
    const close = (changed: boolean) => {
        setOpened(null)
        if (changed) reload()
        focusHeading()
    }
    useBackToClose(opened !== null, () => close(true))

    if (opened) return <AccountDetail summary={opened} onBack={close} backLabel="트레이너 목록" />

    return (
        <section className="flex flex-col gap-4">
            <div>
                <h2 ref={headingRef} tabIndex={-1} className="text-title-sm font-bold text-ink">
                    {access.owner ? "트레이너 정원과 크레딧" : "트레이너 정원"}
                </h2>
                <p className="text-body-sm text-ink-2">정원은 이용 중인 연결만 세요. 멈추거나 끝난 연결은 자리를 차지하지 않아요.</p>
            </div>
            {access.owner && <TrainerInvitations />}
            <RemoteSection remote={remote} label="트레이너 목록" onRetry={reload}>
                {(data) => (
                    <TrainerList
                        data={data}
                        owner={access.owner}
                        onOpen={setOpened}
                        onPage={(next) => {
                            setPage(next)
                            focusHeading()
                        }}
                    />
                )}
            </RemoteSection>
        </section>
    )
}

/**
 * Only for the owner: the server lets nobody else make a trainer, a delegated admin neither. Nothing about invitations is
 * asked for before it is opened. A new link is shown only once, so it must not go away when the list loads again or when
 * this is folded: it stays outside of the list, and once opened it is only hidden.
 */
function TrainerInvitations() {
    const accountId = useSignedIn()?.accountId
    const [open, setOpen] = useState(false)
    const [wasOpened, setWasOpened] = useState(false)
    if (!accountId) return null
    return (
        <div className="flex flex-col gap-3">
            <Button
                className="w-full sm:w-auto sm:self-start"
                aria-expanded={open}
                onClick={() => {
                    setOpen(!open)
                    setWasOpened(true)
                }}
            >
                {open ? "트레이너 초대 접기" : "트레이너 초대"}
            </Button>
            {wasOpened && (
                <section aria-label="트레이너 초대" hidden={!open} inert={!open} className="max-w-2xl">
                    <InvitationIssuer accountId={accountId} kind="TRAINER" />
                </section>
            )}
        </div>
    )
}

type TrainerListProps = {
    data: PageResult<AccountSummary>
    /** Only the owner may see credits. For anyone else they are not asked for. */
    owner: boolean
    onOpen: (trainer: AccountSummary) => void
    onPage: (page: number) => void
}

export function TrainerList({ data, owner, onOpen, onPage }: TrainerListProps) {
    const { items, page, totalPages, totalItems } = data
    if (items.length === 0) {
        return page > 0 ? (
            <EmptyState title="이 페이지에는 트레이너가 없어요" action={<Button onClick={() => onPage(0)}>첫 페이지로</Button>} />
        ) : (
            <EmptyState
                title="아직 트레이너가 없어요"
                body={owner ? "트레이너 초대에서 링크를 만들어 보내세요. 초대를 받으면 여기에서 정원을 정할 수 있어요." : "트레이너가 생기면 여기에서 회원 정원을 정할 수 있어요."}
            />
        )
    }
    return (
        <div className="flex flex-col gap-3">
            <p role="status" className="text-body-sm text-ink-2">
                총 {totalItems}명
            </p>
            <div className="overflow-hidden rounded-panel border border-hairline">
                <div
                    aria-hidden
                    className={`hidden bg-surface px-5 py-2.5 text-caption font-bold text-ink-2 ${owner ? COLUMNS_WITH_CREDITS : COLUMNS}`}
                >
                    <span>트레이너</span>
                    <span>상태</span>
                    <span>회원 정원</span>
                    {owner && <span>AI 크레딧</span>}
                    <span className="w-20" />
                </div>
                <ul aria-label="트레이너 목록" className="divide-y divide-hairline">
                    {items.map((trainer) => (
                        <TrainerRow key={trainer.accountId} trainer={trainer} owner={owner} onOpen={() => onOpen(trainer)} />
                    ))}
                </ul>
            </div>
            {totalPages > 1 && (
                <nav aria-label="트레이너 목록 페이지" className="flex items-center justify-between gap-3">
                    <Button onClick={() => onPage(page - 1)} disabled={page <= 0}>
                        이전
                    </Button>
                    <p className="text-body-sm tabular-nums text-ink-2">
                        {page + 1} / {totalPages}
                    </p>
                    <Button onClick={() => onPage(page + 1)} disabled={page + 1 >= totalPages}>
                        다음
                    </Button>
                </nav>
            )}
        </div>
    )
}

/** No email here: the nickname is enough to choose a row, and the detail shows the rest. */
function TrainerRow({ trainer, owner, onOpen }: { trainer: AccountSummary; owner: boolean; onOpen: () => void }) {
    const suspended = trainer.status === "BANNED" || trainer.trainerStatus === "SUSPENDED"
    return (
        <li className={`flex flex-col gap-3 px-4 py-4 sm:px-5 ${owner ? COLUMNS_WITH_CREDITS : COLUMNS}`}>
            <h3 className="min-w-0 break-words text-body font-bold text-ink">{accountName(trainer)}</h3>
            <div className="flex flex-wrap gap-1.5 lg:contents">
                <div>
                    <Tag tone={suspended ? "danger" : "neutral"}>
                        {trainer.trainerStatus && trainer.trainerStatus !== "APPROVED"
                            ? labelOf(TRAINER_STATUS_LABEL, trainer.trainerStatus)
                            : labelOf(ACCOUNT_STATUS_LABEL, trainer.status)}
                    </Tag>
                </div>
                <div className="tabular-nums">
                    <CapacityTag accountId={trainer.accountId} />
                </div>
                {owner && (
                    <div className="tabular-nums">
                        <CreditTag trainerId={trainer.accountId} />
                    </div>
                )}
            </div>
            <Button
                className="w-full sm:w-auto sm:self-start lg:w-20 lg:self-auto"
                aria-label={`${accountName(trainer)} ${owner ? "정원과 크레딧" : "정원"} 관리`}
                onClick={onOpen}
            >
                관리
            </Button>
        </li>
    )
}
