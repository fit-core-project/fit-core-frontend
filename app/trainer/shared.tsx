"use client"

import { useState, type ReactNode } from "react"
import { lineForRoutine } from "@/utils/routeLine"
import { Button, Notice, Route, Sheet, Skeleton } from "@/components/ui"
import type { PreviewBlock } from "./contract"
import { classifyTrainerError, trainerErrorMessage } from "./errors"
import { describeSets } from "./format"
import type { AccountResource } from "./useAccountResource"

/** Exercises, sets, reps and rest: exactly what an invite shares. */
export function RoutinePreviewList({ blocks, label }: { blocks: PreviewBlock[]; label: string }) {
    return (
        <Route
            line={lineForRoutine(null, blocks.flatMap((block) => block.primaryMuscles))}
            label={label}
            stations={blocks.map((block, index) => ({
                key: String(index),
                title: block.exerciseName,
                meta: describeSets(block.sets).map((line) => (
                    <span key={line} className="block">
                        {line}
                    </span>
                )),
            }))}
        />
    )
}

/** Loading, error and data of one list. Data already on screen stays while it reloads. */
export function ResourceView<T>({
    resource,
    errorTitle,
    children,
}: {
    resource: AccountResource<T>
    errorTitle: string
    children: (data: T) => ReactNode
}) {
    return (
        <>
            {resource.error && (
                <Notice tone="danger" title={errorTitle}>
                    <p>{trainerErrorMessage("load", resource.error)}</p>
                    <Button variant="secondary" className="mt-2" onClick={resource.reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            )}
            {resource.data !== null
                ? children(resource.data)
                : resource.loading && (
                      <div className="flex flex-col gap-2" aria-busy="true">
                          <span className="sr-only">불러오는 중…</span>
                          <Skeleton className="h-16 w-full" />
                          <Skeleton className="h-16 w-full" />
                      </div>
                  )}
        </>
    )
}

export function RefreshButton({ resource, label }: { resource: { loading: boolean; reload: () => void }; label: string }) {
    return (
        <Button variant="ghost" className="-mr-2" loading={resource.loading} onClick={resource.reload} aria-label={`${label} 새로고침`}>
            새로고침
        </Button>
    )
}

export interface Revocation<T> {
    target: T | null
    busy: boolean
    error: string | null
    ask: (item: T) => void
    close: () => void
    confirm: () => Promise<void>
}

/**
 * Confirm, then revoke. A 404 means it is already gone (another tab, expiry, the other side), which is what
 * the user asked for, so it counts as done. `onDone` learns which one it was.
 */
export function useRevocation<T>(
    revoke: (item: T) => Promise<void>,
    onDone: (item: T, outcome: "revoked" | "gone") => void,
    onForbidden: () => void,
): Revocation<T> {
    const [target, setTarget] = useState<T | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const confirm = async () => {
        if (target === null || busy) return
        setBusy(true)
        setError(null)
        let outcome: "revoked" | "gone" = "revoked"
        try {
            await revoke(target)
        } catch (cause) {
            const kind = classifyTrainerError(cause)
            if (kind !== "notFound") {
                setBusy(false)
                if (kind === "forbidden") onForbidden()
                else setError(trainerErrorMessage("revoke", kind))
                return
            }
            outcome = "gone"
        }
        setBusy(false)
        setTarget(null)
        onDone(target, outcome)
    }

    return {
        target,
        busy,
        error,
        ask: (item) => {
            setError(null)
            setTarget(item)
        },
        close: () => {
            if (!busy) setTarget(null)
        },
        confirm,
    }
}

export function ConfirmSheet({
    open,
    title,
    description,
    confirmLabel,
    danger,
    busy,
    error,
    onConfirm,
    onClose,
    children,
}: {
    open: boolean
    title: string
    description: string
    confirmLabel: string
    danger?: boolean
    busy: boolean
    error?: string | null
    onConfirm: () => void
    onClose: () => void
    children?: ReactNode
}) {
    return (
        <Sheet
            open={open}
            onClose={onClose}
            title={title}
            description={description}
            footer={
                <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" size="lg" disabled={busy} onClick={onClose}>
                        닫기
                    </Button>
                    <Button variant={danger ? "danger" : "primary"} size="lg" loading={busy} onClick={onConfirm}>
                        {confirmLabel}
                    </Button>
                </div>
            }
        >
            {children}
            {error && <Notice tone="danger">{error}</Notice>}
        </Sheet>
    )
}
