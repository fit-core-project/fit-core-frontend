"use client"

import { useCallback, useState, type FormEvent } from "react"
import { Button, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import { useAccess, useBackToClose, useFocusTarget, useRemote } from "../_lib/accessSession"
import { ROLES, type AccountSearch, type AccountSummary } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import {
    ACCOUNT_STATUS_LABEL,
    EMPTY_SEARCH,
    FILTER_STATUSES,
    ROLE_LABEL,
    TRAINER_STATUS_LABEL,
    accountName,
    buildAccountSearch,
    countLabel,
    formatDateTime,
    labelOf,
    searchConditions,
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

/** What is being typed. The role and status have no draft: they apply on press and live in the search itself. */
type QueryDraft = Pick<AccountSearchDraft, "queryType" | "query">

/** The search text and the opened account stay in component state: never in the URL, storage or a shared cache. */
export default function AccountsPanel() {
    const { access } = useAccess()
    const [draft, setDraft] = useState<QueryDraft>(EMPTY_SEARCH)
    const [queryError, setQueryError] = useState<string>()
    const [search, setSearch] = useState<AccountSearch>({ page: 0 })
    const [opened, setOpened] = useState<AccountSummary | null>(null)
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.searchAccounts(search, signal), [search])
    const { remote, reload } = useRemote(load)
    const [resultsRef, focusResults] = useFocusTarget<HTMLHeadingElement>()

    const close = (changed: boolean) => {
        setOpened(null)
        if (changed) reload()
        focusResults()
    }
    // The browser does not say what was changed in the detail, so the list is loaded again.
    useBackToClose(opened !== null, () => close(true))

    if (opened) return <AccountDetail summary={opened} onBack={close} />

    const edit = (patch: Partial<QueryDraft>) => {
        setDraft((previous) => ({ ...previous, ...patch }))
        setQueryError(undefined)
    }

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const result = buildAccountSearch({ ...draft, role: search.role ?? "", status: search.status ?? "" })
        if ("error" in result) {
            setQueryError(result.error)
            return
        }
        setSearch(result.search)
        focusResults()
    }

    /** Applies at once, next to the text that was last searched for. Text still being typed waits for its own button. */
    const filter = (patch: Pick<AccountSearch, "role" | "status">) => setSearch((previous) => ({ ...previous, ...patch, page: 0 }))

    const reset = () => {
        setDraft(EMPTY_SEARCH)
        setQueryError(undefined)
        setSearch({ page: 0 })
    }

    const conditions = searchConditions(search)

    return (
        <div className="flex flex-col gap-6">
            <Surface tone="sunken">
                <form
                    onSubmit={submit}
                    noValidate
                    aria-label="계정 검색"
                    className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
                >
                    <TextField
                        label="검색어"
                        optional
                        value={draft.query}
                        error={queryError}
                        maxLength={254}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="search"
                        onChange={(event) => edit({ query: event.target.value })}
                    />
                    <div className="flex items-end gap-2">
                        <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
                            <SelectField
                                label="검색 기준"
                                value={draft.queryType}
                                options={QUERY_TYPES}
                                onChange={(queryType) => edit({ queryType: queryType || EMPTY_SEARCH.queryType })}
                            />
                        </div>
                        <Button type="submit" variant="primary">
                            검색
                        </Button>
                        <Button variant="ghost" onClick={reset}>
                            초기화
                        </Button>
                    </div>
                </form>
            </Surface>

            <div className="flex flex-col gap-3">
                <FilterChips label="역할" value={search.role} options={toOptions(ROLES, ROLE_LABEL)} onChange={(role) => filter({ role })} />
                <FilterChips
                    label="상태"
                    value={search.status}
                    options={toOptions(FILTER_STATUSES, ACCOUNT_STATUS_LABEL)}
                    onChange={(status) => filter({ status })}
                />
            </div>

            <section className="flex flex-col gap-3">
                <div>
                    <h2 ref={resultsRef} tabIndex={-1} className="text-title-sm font-bold text-ink">
                        계정 목록
                    </h2>
                    <p className="break-words text-body-sm text-ink-2">{conditions.length > 0 ? `조건: ${conditions.join(", ")}` : "전체 계정"}</p>
                </div>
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

            <p className="text-body-sm text-ink-2">
                새로 가입한 계정은 모두 일반 회원이에요.{" "}
                {access.owner
                    ? "계정을 열면 역할을 바꾸거나 이용을 정지하고 복구할 수 있어요."
                    : "계정을 열면 회원과 트레이너의 이용 상태와 정원을 관리할 수 있어요. 역할은 소유자만 바꿀 수 있어요."}
            </p>
        </div>
    )
}

type FilterChipsProps<T extends string> = {
    label: string
    value: T | undefined
    options: { value: T; label: string }[]
    onChange: (value: T | undefined) => void
}

/** One choice out of a few, applied on press. Pressing the current choice again sends nothing. */
function FilterChips<T extends string>({ label, value, options, onChange }: FilterChipsProps<T>) {
    return (
        <div role="group" aria-label={`${label} 필터`} className="flex flex-wrap items-center gap-2">
            <span aria-hidden className="w-8 shrink-0 text-body-sm font-bold text-ink">
                {label}
            </span>
            {[{ value: undefined, label: "전체" }, ...options].map((option) => (
                <ToggleChip
                    key={option.label}
                    pressed={option.value === value}
                    onClick={() => {
                        if (option.value !== value) onChange(option.value)
                    }}
                >
                    {option.label}
                </ToggleChip>
            ))}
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
