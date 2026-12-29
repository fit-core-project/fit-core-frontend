"use client"

import { useCallback, useState, type FormEvent } from "react"
import { Button, Notice, Section, Surface, Tag, TextField } from "@/components/ui"
import { useAccess, useFocusTarget, useRemote, type Remote } from "../_lib/accessSession"
import { isAccessFailure, toTrainerAdminError, type Capacity } from "../_lib/trainerAdminApi"
import { capacityAdminApi } from "../_lib/trainerAdminClient"
import { DEFAULT_MAX_MEMBERS, capacityFailureMessage, capacityLabel, capacityNotice, readMaxMembers } from "../_lib/trainerAdminModel"
import { Facts, OutcomeNotice, RemoteSection, type Outcome } from "./parts"

export function useCapacity(accountId: string) {
    return useRemote(useCallback((signal: AbortSignal) => capacityAdminApi.getCapacity(accountId, signal), [accountId]))
}

/** One trainer's capacity in the account list. The search DTO has no capacity, so each trainer row asks for its own. */
export function CapacityTag({ accountId }: { accountId: string }) {
    const { remote } = useCapacity(accountId)
    return <CapacityTagView remote={remote} />
}

export function CapacityTagView({ remote }: { remote: Remote<Capacity | null> }) {
    if (remote.phase === "loading") return <Tag>정원 확인 중</Tag>
    if (remote.phase === "failed" || !remote.data) return <Tag>정원 확인 안 됨</Tag>
    return <Tag tone={remote.data.remaining === 0 ? "danger" : "neutral"}>{capacityLabel(remote.data)}</Tag>
}

type CapacitySectionProps = {
    accountId: string
    /** False while the trainer is suspended: the numbers stay visible but cannot be changed. */
    editable: boolean
}

/** Nothing is written until the admin presses save, including the default shown for a trainer without a capacity. */
export default function CapacitySection({ accountId, editable }: CapacitySectionProps) {
    const { lock } = useAccess()
    const { remote, reload } = useCapacity(accountId)
    /** What the admin typed. Null shows the saved capacity, or the default when there is none. */
    const [draft, setDraft] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()

    const save = async (maxMembers: number) => {
        setPending(true)
        setOutcome(null)
        try {
            const saved = await capacityAdminApi.setCapacity(accountId, maxMembers)
            setDraft(null)
            setOutcome({ tone: "info", title: "정원을 저장했어요", body: capacityLabel(saved) })
        } catch (cause) {
            const error = toTrainerAdminError(cause)
            if (isAccessFailure(error)) {
                lock(error)
                return
            }
            // The typed number stays, next to the member count loaded again below.
            setOutcome({ tone: "danger", ...capacityFailureMessage(error) })
        }
        setPending(false)
        reload()
        focusOutcome()
    }

    return (
        <Section title="회원 정원">
            <div ref={outcomeRef} tabIndex={-1}>
                <OutcomeNotice outcome={outcome} />
            </div>
            <RemoteSection remote={remote} label="회원 정원" onRetry={reload}>
                {(capacity) =>
                    capacity ? (
                        <Surface className="flex flex-col gap-5">
                            <CapacityFacts capacity={capacity} />
                            {editable ? (
                                <CapacityForm
                                    capacity={capacity}
                                    value={draft ?? String(capacity.maxMembers ?? DEFAULT_MAX_MEMBERS)}
                                    pending={pending}
                                    onChange={setDraft}
                                    onSave={save}
                                />
                            ) : (
                                <p className="text-body-sm text-ink-2">이용 중인 트레이너의 정원만 바꿀 수 있어요. 정지된 계정은 복구한 뒤 조정하세요.</p>
                            )}
                        </Surface>
                    ) : (
                        <Notice title="지금은 정원을 확인할 수 없어요">
                            <p>서버에서 정원 기능이 꺼져 있거나 트레이너가 아닌 계정이에요. 계정 관리는 그대로 할 수 있어요.</p>
                            <Button className="mt-2" onClick={reload}>
                                다시 시도
                            </Button>
                        </Notice>
                    )
                }
            </RemoteSection>
        </Section>
    )
}

export function CapacityFacts({ capacity }: { capacity: Capacity }) {
    const notice = capacityNotice(capacity)
    return (
        <div className="flex flex-col gap-3">
            <Facts
                items={[
                    ["최대 회원 수", capacity.maxMembers === null ? "설정 안 됨" : `${capacity.maxMembers}명`],
                    ["현재 회원", `${capacity.activeCount}명`],
                    ["남은 자리", `${capacity.remaining}자리`],
                ]}
            />
            {notice && <p className="text-body-sm font-bold text-danger-ink">{notice}</p>}
        </div>
    )
}

type CapacityFormProps = {
    capacity: Capacity
    value: string
    pending: boolean
    onChange: (value: string) => void
    onSave: (maxMembers: number) => void
}

export function CapacityForm({ capacity, value, pending, onChange, onSave }: CapacityFormProps) {
    const input = readMaxMembers(value, capacity.activeCount)
    const next = "maxMembers" in input ? input.maxMembers : null
    const canSave = next !== null && next !== capacity.maxMembers

    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (next !== null && canSave && !pending) onSave(next)
    }

    return (
        <form onSubmit={submit} noValidate aria-label="회원 정원 변경" className="flex flex-col gap-4">
            <TextField
                label="바꿀 최대 회원 수"
                hint={
                    capacity.maxMembers === null
                        ? `${DEFAULT_MAX_MEMBERS}명은 아직 저장되지 않은 기본값이에요. 저장해야 적용돼요.`
                        : "현재 회원 수보다 적게 정할 수 없어요. 정원을 줄여도 기존 회원은 그대로예요."
                }
                value={value}
                error={"error" in input ? input.error : undefined}
                suffix="명"
                inputMode="numeric"
                autoComplete="off"
                required
                disabled={pending}
                onChange={(event) => onChange(event.target.value)}
            />
            <div>
                <Button type="submit" variant="primary" loading={pending} disabled={!canSave}>
                    {pending ? "저장 중" : "정원 저장"}
                </Button>
            </div>
        </form>
    )
}
