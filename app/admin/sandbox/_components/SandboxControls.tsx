"use client"

import { useState, type ReactNode } from "react"
import { classifyTrainerError, trainerErrorMessage } from "@/app/trainer/errors"
import { ConfirmSheet } from "@/app/trainer/shared"
import type { AccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Notice, Section, Skeleton, Surface } from "@/components/ui"
import { httpStatusOf } from "@/utils/activeWorkout"
import type { SandboxState, SeedAnswer } from "../_lib/sandboxContract"
import { sandboxCode } from "../_lib/sandboxSession"

export type Action = "prepare" | "reset"

export const DONE: Record<Action, string> = {
    prepare: "테스트 계정을 준비했어요. 역할을 골라 주세요.",
    reset: "테스트 데이터를 처음 상태로 되돌렸어요. 역할을 다시 골라 주세요.",
}

export function actionFailure(cause: unknown): string {
    const code = sandboxCode(cause)
    if (code === "SANDBOX_BUSY") return "다른 요청을 처리하고 있어 바뀐 내용이 없어요. 잠시 뒤 다시 눌러 주세요."
    if (code === "SANDBOX_NOT_READY") return "테스트 계정이 아직 없어요. 먼저 준비해 주세요."
    const kind = classifyTrainerError(cause)
    if (kind === "unavailable" || kind === "malformed") return "처리됐는지 확인하지 못했어요. 아래 상태를 확인한 뒤 다시 눌러 주세요."
    return trainerErrorMessage("load", kind)
}

export const seedDone = ({ status, baseDate }: SeedAnswer): string =>
    status === "CREATED"
        ? `회원 10명의 샘플 기록을 채웠어요. 기준일은 ${baseDate}이에요.`
        : `샘플 기록이 이미 있어 바꾸지 않았어요. 기준일은 ${baseDate}이에요.`

/** Nothing is sent again or removed on its own, so every text says what the owner can do. */
export function seedFailure(cause: unknown): string {
    const code = sandboxCode(cause)
    if (code === "SANDBOX_BUSY") return actionFailure(cause)
    if (code === "SANDBOX_NOT_READY") return "테스트 계정이 모두 준비되지 않아 샘플 기록을 채우지 않았어요. 먼저 준비해 주세요."
    const status = httpStatusOf(cause)
    if (status === 409) {
        return "샘플 기록을 채우지 않았어요. 회원에게 이미 다른 기록이 있거나 샘플이 일부만 남아 있을 수 있어요. 자동으로 다시 시도하거나 지우지 않으니 회원 화면에서 기록을 확인해 주세요."
    }
    if (status === 404) return "이 서버에는 아직 샘플 기록 기능이 없어요."
    const kind = classifyTrainerError(cause)
    if (kind === "unavailable" || kind === "malformed") {
        return "샘플 기록이 채워졌는지 확인하지 못했어요. 회원 화면에서 확인한 뒤 다시 눌러 주세요. 이미 채워졌다면 또 만들지 않아요."
    }
    return trainerErrorMessage("load", kind)
}

/** What the server says about the test accounts. `children` are the roles, shown only while it says that they are there. */
export function SandboxStatus({
    state,
    preparing,
    onPrepare,
    children,
}: {
    state: AccountResource<SandboxState>
    preparing: boolean
    onPrepare: () => void
    children: ReactNode
}) {
    if (state.loading) {
        return (
            <div aria-busy="true">
                <span className="sr-only">테스트 환경을 확인하고 있어요</span>
                <Skeleton className="h-28 w-full" />
            </div>
        )
    }
    if (state.error === "notFound" || state.error === "forbidden") {
        return (
            <EmptyState
                title="지금은 쓸 수 없는 기능이에요"
                body="서버에서 역할 테스트를 열지 않았어요."
                action={<Button onClick={state.reload}>다시 확인</Button>}
            />
        )
    }
    if (state.error) {
        return (
            <Notice tone="danger" title="테스트 환경을 확인하지 못했어요">
                <p>{trainerErrorMessage("load", state.error)}</p>
                <Button className="mt-3" onClick={state.reload}>
                    다시 확인
                </Button>
            </Notice>
        )
    }
    if (state.data?.ready) return <>{children}</>
    /** Some accounts are there already and stay as they are. */
    const adding = state.data !== null && state.data.personas.length > 0
    return (
        state.data && (
            <EmptyState
                title={adding ? "테스트 회원을 추가해 주세요" : "테스트 계정이 아직 없어요"}
                body={
                    adding
                        ? "회원 3부터 회원 10까지 새로 만들어요. 지금 있는 테스트 계정과 기록은 그대로 두고, 실제 회원은 바뀌지 않아요."
                        : "트레이너와 회원을 테스트용으로 만들어요. 실제 회원은 바뀌지 않아요."
                }
                action={
                    <Button variant="primary" loading={preparing} onClick={onPrepare}>
                        {adding ? "테스트 회원 추가" : "테스트 계정 준비"}
                    </Button>
                }
            />
        )
    )
}

/** Only for a server that has all ten members. It adds records and never removes any. */
export function SeedSection({ disabled, seeding, onSeed }: { disabled: boolean; seeding: boolean; onSeed: () => void }) {
    return (
        <Section title="샘플 기록">
            <Surface className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-body-sm text-ink">회원 10명에게 연습용 샘플 기록을 채워요. 누를 때만 채우고, 이미 있으면 그대로 둬요.</p>
                <Button className="shrink-0" disabled={disabled} loading={seeding} onClick={onSeed}>
                    샘플 기록 채우기
                </Button>
            </Surface>
        </Section>
    )
}

export function ResetSection({ disabled, onAsk }: { disabled: boolean; onAsk: () => void }) {
    return (
        <Section title="테스트 데이터">
            <Surface className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-body-sm text-ink">모든 테스트 계정의 데이터를 지우고 처음 상태로 되돌려요.</p>
                <Button variant="danger-ghost" className="shrink-0" disabled={disabled} onClick={onAsk}>
                    테스트 데이터 초기화
                </Button>
            </Surface>
        </Section>
    )
}

/** Mounted per question, so a tick never carries over to the next one. */
export function ResetSheet({
    busy,
    writing = false,
    otherTabs = "다른 탭에서도 테스트하고 있다면 저장이나 삭제가 끝난 뒤에 초기화해 주세요.",
    onConfirm,
    onClose,
}: {
    busy: boolean
    writing?: boolean
    otherTabs?: string
    onConfirm: () => void
    onClose: () => void
}) {
    const [confirmed, setConfirmed] = useState(false)
    const [refused, setRefused] = useState(false)
    return (
        <ConfirmSheet
            open
            title="테스트 데이터를 초기화할까요?"
            description="트레이너와 모든 테스트 회원의 테스트 데이터만 지워요."
            confirmLabel="초기화"
            danger
            busy={busy}
            error={
                writing
                    ? "보낸 요청을 아직 처리하고 있어요. 끝난 뒤 초기화를 눌러 주세요."
                    : refused && !confirmed
                      ? "확인한 뒤 선택해야 초기화할 수 있어요."
                      : null
            }
            onConfirm={() => (confirmed ? onConfirm() : setRefused(true))}
            onClose={() => !busy && onClose()}
        >
            <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                <li>기록, 연결, 공유, 동의처럼 테스트하며 만든 내용이 없어지고 되돌릴 수 없어요.</li>
                <li>실제 회원과 내 기록은 지우지 않아요.</li>
                <li>이미 쓴 AI 횟수와 예산은 돌아오지 않아요.</li>
                <li>{otherTabs}</li>
                <li>늦게 끝난 요청은 초기화한 뒤에도 저장될 수 있어요. 그런 내용이 남으면 한 번 더 초기화해 주세요.</li>
            </ul>
            <label className="my-3 flex min-h-11 items-center gap-3 text-body-sm font-medium text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-brand"
                    checked={confirmed}
                    disabled={busy}
                    onChange={(event) => setConfirmed(event.target.checked)}
                />
                테스트 데이터만 지우는 것을 확인했어요
            </label>
        </ConfirmSheet>
    )
}
