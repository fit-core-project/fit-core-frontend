"use client"

import { useCallback, useState, type FormEvent } from "react"
import { Button, Surface, Tag, TextField } from "@/components/ui"
import { useAccess, useFocusTarget, useRemote } from "../_lib/accessSession"
import { ACCOUNT_STATUSES, ROLES, type AccountSearch, type AccountSummary } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import {
    ACCOUNT_STATUS_LABEL,
    EMPTY_SEARCH,
    ROLE_LABEL,
    TRAINER_STATUS_LABEL,
    accountName,
    buildAccountSearch,
    countLabel,
    formatDateTime,
    labelOf,
    toOptions,
    type AccountSearchDraft,
} from "../_lib/trainerAdminModel"
import AccountDetail from "./AccountDetail"
import { CapacityTag } from "./CapacitySection"
import { PagedList, RemoteSection, SelectField } from "./parts"

const QUERY_TYPES: { value: AccountSearchDraft["queryType"]; label: string }[] = [
    { value: "NICKNAME_PREFIX", label: "닉네임 앞부분" },
    { value: "EMAIL_EXACT", label: "이메일 전체" },
]

/** The search text and the opened account stay in component state: never in the URL, storage or a shared cache. */
export default function AccountsPanel() {
    const { access } = useAccess()
    const [draft, setDraft] = useState<AccountSearchDraft>(EMPTY_SEARCH)
    const [queryError, setQueryError] = useState<string>()
    const [search, setSearch] = useState<AccountSearch>({ page: 0 })
    const [opened, setOpened] = useState<AccountSummary | null>(null)
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.searchAccounts(search, signal), [search])
    const { remote, reload } = useRemote(load)
    const [resultsRef, focusResults] = useFocusTarget<HTMLHeadingElement>()

    if (opened) {
        return (
            <AccountDetail
                summary={opened}
                onBack={(changed) => {
                    setOpened(null)
                    if (changed) reload()
                    focusResults()
                }}
            />
        )
    }

    const edit = (patch: Partial<AccountSearchDraft>) => {
        setDraft((previous) => ({ ...previous, ...patch }))
        setQueryError(undefined)
    }

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const result = buildAccountSearch(draft)
        if ("error" in result) {
            setQueryError(result.error)
            return
        }
        setSearch(result.search)
        focusResults()
    }

    const reset = () => {
        setDraft(EMPTY_SEARCH)
        setQueryError(undefined)
        setSearch({ page: 0 })
    }

    return (
        <div className="flex flex-col gap-6">
            <p className="text-body-sm text-ink-2">
                새로 가입한 계정은 모두 일반 회원이에요.{" "}
                {access.owner
                    ? "계정 상세에서 트레이너나 관리자로 바꾸거나 회원으로 되돌릴 수 있어요."
                    : "역할은 소유자만 바꿀 수 있어요. 계정 상세에서 회원과 트레이너의 이용 상태와 정원을 관리하세요."}
            </p>
            <Surface tone="sunken">
                <form onSubmit={submit} noValidate aria-label="계정 검색" className="flex flex-col gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <SelectField
                            label="검색 기준"
                            value={draft.queryType}
                            options={QUERY_TYPES}
                            onChange={(queryType) => edit({ queryType: queryType || EMPTY_SEARCH.queryType })}
                        />
                        <TextField
                            label="검색어"
                            optional
                            value={draft.query}
                            error={queryError}
                            maxLength={254}
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            onChange={(event) => edit({ query: event.target.value })}
                        />
                        <SelectField
                            label="역할"
                            value={draft.role}
                            options={toOptions(ROLES, ROLE_LABEL)}
                            emptyLabel="전체"
                            onChange={(role) => edit({ role })}
                        />
                        <SelectField
                            label="계정 상태"
                            value={draft.status}
                            options={toOptions(ACCOUNT_STATUSES, ACCOUNT_STATUS_LABEL)}
                            emptyLabel="전체"
                            onChange={(status) => edit({ status })}
                        />
                    </div>
                    <div className="flex gap-2">
                        <Button type="submit" variant="primary">
                            검색
                        </Button>
                        <Button variant="ghost" onClick={reset}>
                            초기화
                        </Button>
                    </div>
                </form>
            </Surface>

            <section className="flex flex-col gap-3">
                <h2 ref={resultsRef} tabIndex={-1} className="text-title-sm font-bold text-ink">
                    계정 목록
                </h2>
                <RemoteSection remote={remote} label="계정 목록" onRetry={reload}>
                    {(data) => (
                        <PagedList
                            data={data}
                            label="계정 목록"
                            emptyTitle="조건에 맞는 계정이 없어요"
                            emptyBody="검색어나 필터를 바꿔 보세요."
                            itemKey={(account) => account.accountId}
                            onPage={(page) => {
                                setSearch({ ...search, page })
                                focusResults()
                            }}
                        >
                            {(account) => <AccountRow account={account} onOpen={() => setOpened(account)} />}
                        </PagedList>
                    )}
                </RemoteSection>
            </section>
        </div>
    )
}

export function AccountRow({ account, onOpen }: { account: AccountSummary; onOpen: () => void }) {
    return (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div>
                    <h3 className="break-words text-body font-bold text-ink">{accountName(account)}</h3>
                    <p className="break-words text-body-sm text-ink-2">{account.maskedEmail ?? "이메일 비공개"}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                    <Tag>{labelOf(ROLE_LABEL, account.role)}</Tag>
                    {account.owner && <Tag>소유자</Tag>}
                    <Tag tone={account.status === "BANNED" ? "danger" : "neutral"}>계정 {labelOf(ACCOUNT_STATUS_LABEL, account.status)}</Tag>
                    {account.trainerStatus && <Tag>트레이너 {labelOf(TRAINER_STATUS_LABEL, account.trainerStatus)}</Tag>}
                    {account.activeLinkCount !== null && <Tag>활성 연결 {countLabel(account.activeLinkCount, "개")}</Tag>}
                    {account.role === "TRAINER" && <CapacityTag accountId={account.accountId} />}
                </div>
                <p className="text-caption text-ink-2">가입 {formatDateTime(account.createdAt)}</p>
            </div>
            <Button onClick={onOpen} aria-label={`${accountName(account)} ${account.maskedEmail ?? ""} 상세 보기`}>
                상세 보기
            </Button>
        </div>
    )
}
