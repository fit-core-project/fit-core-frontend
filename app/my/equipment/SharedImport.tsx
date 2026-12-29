"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Copy } from "lucide-react"
import { useActingRole } from "@/app/trainer/actingRole"
import trainerApi from "@/app/trainer/api"
import { classifyTrainerError, trainerErrorMessage } from "@/app/trainer/errors"
import { ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Notice, Section, Sheet, Surface, ToggleChip } from "@/components/ui"
import equipmentApi from "./equipmentApi"
import { type Equipment, weightsSummary, type WeightUnit } from "./equipmentModel"

/**
 * Only for an account the server calls a trainer. While that is unknown nothing is shown: for everyone else it would be a
 * message about something they do not have. The owner has it in the trainer mode.
 */
export function ImportEntry({ accountId, disabled, onOpen }: { accountId: string; disabled: boolean; onOpen: () => void }) {
    const me = useActingRole(useAccountResource(accountId, trainerApi.getMe).data)
    if (me?.role !== "TRAINER") return null
    return (
        <Section title="회원이 공유한 장비">
            <Surface tone="sunken" className="flex flex-col gap-3">
                <p className="text-body-sm text-ink">연결된 회원이 공유한 장비의 중량 목록을 내 장비로 복사할 수 있어요.</p>
                <Button variant="secondary" block icon={<Copy className="size-4" aria-hidden />} disabled={disabled} onClick={onOpen}>
                    회원 장비 가져오기
                </Button>
            </Surface>
        </Section>
    )
}

interface PickProps {
    accountId: string
    unit: WeightUnit
    exerciseName: (exerciseId: string) => string
    /** Gets the row as the member shares it at that moment. Nothing is saved yet. */
    onCopy: (item: Equipment) => void
}

export function ImportSheet({ onClose, ...pick }: PickProps & { onClose: () => void }) {
    const links = useAccountResource(pick.accountId, trainerApi.listLinks)
    const [linkId, setLinkId] = useState<string | null>(null)
    return (
        <Sheet open onClose={onClose} title="회원 장비 가져오기" description="회원이 직접 공유한 장비만 보여요. 복사해도 회원의 장비는 바뀌지 않아요.">
            <div className="flex flex-col gap-5">
                <ResourceView resource={links} errorTitle="연결된 회원을 불러오지 못했어요">
                    {(members) =>
                        members.length === 0 ? (
                            <EmptyState title="연결된 회원이 없어요" body="회원과 연결되고 회원이 장비를 공유하면 여기에서 볼 수 있어요." />
                        ) : (
                            <div role="group" aria-label="회원 고르기" className="flex flex-wrap gap-2">
                                {members.map((member) => (
                                    <ToggleChip key={member.linkId} pressed={member.linkId === linkId} onClick={() => setLinkId(member.linkId)} className="max-w-full">
                                        <span className="truncate">{member.partnerAlias}</span>
                                    </ToggleChip>
                                ))}
                            </div>
                        )
                    }
                </ResourceView>
                {linkId !== null && <MemberEquipment key={linkId} linkId={linkId} {...pick} />}
            </div>
        </Sheet>
    )
}

function MemberEquipment({ accountId, linkId, unit, exerciseName, onCopy }: PickProps & { linkId: string }) {
    const load = useCallback((account: string) => equipmentApi.listShared(account, linkId), [linkId])
    const shared = useAccountResource(accountId, load)
    const [checking, setChecking] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const lock = useRef(false)
    const onScreen = useRef(false)

    useEffect(() => {
        onScreen.current = true
        return () => {
            onScreen.current = false
        }
    }, [])

    /** Asks again first: the member may have stopped sharing since the list was loaded. */
    const copy = async (id: string) => {
        if (lock.current) return
        lock.current = true
        setChecking(id)
        setError(null)
        try {
            const current = (await load(accountId)).find((item) => item.id === id)
            // Closed or another member chosen in the meantime: a form that opens by itself would be a surprise.
            if (!onScreen.current) return
            if (current) return onCopy(current)
            setError("이 장비는 더 이상 공유되지 않아요. 목록을 새로 불러왔어요.")
            shared.reload()
        } catch (cause) {
            const kind = classifyTrainerError(cause)
            // Loading it again drops the rows and says why.
            if (kind === "forbidden") shared.reload()
            else setError(trainerErrorMessage("load", kind))
        } finally {
            lock.current = false
            setChecking(null)
        }
    }

    if (shared.error === "forbidden") {
        // The server does not say which of these it is.
        return (
            <Notice title="이 회원의 장비를 볼 수 없어요">
                <p>연결이 끝났거나, 회원이 운동 기록을 공유하지 않는 상태일 수 있어요.</p>
                <Button variant="secondary" className="mt-2" onClick={shared.reload}>
                    다시 확인
                </Button>
            </Notice>
        )
    }

    return (
        <div className="flex flex-col gap-3">
            {error && <Notice tone="danger">{error}</Notice>}
            <ResourceView resource={shared} errorTitle="공유한 장비를 불러오지 못했어요">
                {(items) =>
                    items.length === 0 ? (
                        <EmptyState title="공유한 장비가 없어요" body="회원이 장비마다 직접 공유를 켜야 보여요." />
                    ) : (
                        <ul className="flex flex-col divide-y divide-hairline">
                            {items.map((item) => {
                                const name = item.alias || "별명 없는 장비"
                                return (
                                    <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                                        <div className="flex min-w-0 flex-col gap-0.5">
                                            <p className="text-body font-bold text-ink [overflow-wrap:anywhere]">{name}</p>
                                            <p className="text-body-sm text-ink-2 [overflow-wrap:anywhere]">
                                                {[exerciseName(item.exerciseId), item.gymName].filter(Boolean).join(" · ")}
                                            </p>
                                            <p className="text-body-sm tabular-nums text-ink">{weightsSummary(item, unit)}</p>
                                        </div>
                                        <Button
                                            variant="secondary"
                                            className="shrink-0"
                                            loading={checking === item.id}
                                            disabled={checking !== null}
                                            onClick={() => void copy(item.id)}
                                            aria-label={`${name} 복사하기`}
                                        >
                                            복사하기
                                        </Button>
                                    </li>
                                )
                            })}
                        </ul>
                    )
                }
            </ResourceView>
        </div>
    )
}
