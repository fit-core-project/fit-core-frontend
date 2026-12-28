"use client"

import { useId, type ReactNode } from "react"
import { Button, EmptyState, Notice, Skeleton, cx } from "@/components/ui"
import type { Remote } from "../_lib/accessSession"
import type { PageResult } from "../_lib/trainerAdminApi"
import { failureMessage } from "../_lib/trainerAdminModel"

export interface Outcome {
    tone: "info" | "danger"
    title: string
    body?: string
}

type SelectFieldProps<T extends string> = {
    label: string
    value: T | ""
    options: { value: T; label: string }[]
    /** Text of the empty choice; leave out when a value is always selected. */
    emptyLabel?: string
    hint?: string
    error?: string
    disabled?: boolean
    onChange: (value: T | "") => void
}

export function SelectField<T extends string>({ label, value, options, emptyLabel, hint, error, disabled, onChange }: SelectFieldProps<T>) {
    const id = useId()
    const note = error ?? hint
    return (
        <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor={id} className="text-body-sm font-bold text-ink">
                {label}
            </label>
            <select
                id={id}
                value={value}
                disabled={disabled}
                aria-invalid={error ? true : undefined}
                aria-describedby={note ? `${id}-note` : undefined}
                onChange={(event) => onChange(options.find((option) => option.value === event.target.value)?.value ?? "")}
                className="min-h-13 w-full rounded-control border border-rail bg-ground px-4 text-body text-ink hover:border-ink-3 aria-[invalid=true]:border-danger"
            >
                {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
                {options.map((option) => (
                    <option key={option.value} value={option.value}>
                        {option.label}
                    </option>
                ))}
            </select>
            {note && (
                <p id={`${id}-note`} role={error ? "alert" : undefined} className={cx("text-caption", error ? "text-danger-ink" : "text-ink-2")}>
                    {note}
                </p>
            )}
        </div>
    )
}

type CheckboxFieldProps = {
    label: string
    hint?: string
    error?: string
    checked: boolean
    disabled?: boolean
    onChange: (checked: boolean) => void
}

export function CheckboxField({ label, hint, error, checked, disabled, onChange }: CheckboxFieldProps) {
    const id = useId()
    const note = error ?? hint
    return (
        <div className="flex flex-col gap-1">
            <label className="flex min-h-11 items-center gap-3 text-body-sm font-bold text-ink">
                <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={note ? `${id}-note` : undefined}
                    onChange={(event) => onChange(event.target.checked)}
                    className="size-5 shrink-0 accent-brand"
                />
                {label}
            </label>
            {note && (
                <p id={`${id}-note`} role={error ? "alert" : undefined} className={cx("text-caption", error ? "text-danger-ink" : "text-ink-2")}>
                    {note}
                </p>
            )}
        </div>
    )
}

type RemoteSectionProps<T> = {
    remote: Remote<T>
    /** What is loading, e.g. "계정 목록". */
    label: string
    onRetry: () => void
    children: (data: T) => ReactNode
}

export function RemoteSection<T>({ remote, label, onRetry, children }: RemoteSectionProps<T>) {
    if (remote.phase === "loading") {
        return (
            <div role="status" className="flex flex-col gap-3">
                <span className="sr-only">{label} 불러오는 중</span>
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
            </div>
        )
    }
    if (remote.phase === "failed") {
        const message = failureMessage(remote.error)
        return (
            <Notice tone="danger" title={message.title}>
                <p>{message.body}</p>
                <Button className="mt-2" onClick={onRetry}>
                    다시 시도
                </Button>
            </Notice>
        )
    }
    return <>{children(remote.data)}</>
}

type PagedListProps<T> = {
    data: PageResult<T>
    label: string
    emptyTitle: string
    emptyBody: string
    itemKey: (item: T) => string
    onPage: (page: number) => void
    children: (item: T) => ReactNode
}

export function PagedList<T>({ data, label, emptyTitle, emptyBody, itemKey, onPage, children }: PagedListProps<T>) {
    const { items, page, totalPages, totalItems } = data

    // A decision can empty the last page; send the admin back instead of saying there is nothing at all.
    if (items.length === 0) {
        return page > 0 ? (
            <EmptyState
                title="이 페이지에는 항목이 없어요"
                action={<Button onClick={() => onPage(0)}>첫 페이지로</Button>}
            />
        ) : (
            <EmptyState title={emptyTitle} body={emptyBody} />
        )
    }

    return (
        <div className="flex flex-col gap-3">
            <p role="status" className="text-body-sm text-ink-2">
                총 {totalItems}건
            </p>
            <ul aria-label={label} className="flex flex-col gap-3">
                {items.map((item) => (
                    <li key={itemKey(item)} className="rounded-panel border border-hairline bg-ground p-4 sm:p-5">
                        {children(item)}
                    </li>
                ))}
            </ul>
            {totalPages > 1 && (
                <nav aria-label={`${label} 페이지`} className="flex items-center justify-between gap-3">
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

/** Label/value pairs. */
export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
    return (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {items.map(([label, value]) => (
                <div key={label} className="min-w-0">
                    <dt className="text-caption text-ink-2">{label}</dt>
                    <dd className="break-words text-body-sm font-medium text-ink">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

export function OutcomeNotice({ outcome }: { outcome: Outcome | null }) {
    if (!outcome) return null
    return (
        <Notice tone={outcome.tone} title={outcome.title}>
            {outcome.body && <p>{outcome.body}</p>}
        </Notice>
    )
}
