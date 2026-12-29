"use client"

import { useCallback, useId, useMemo, useRef, useState } from "react"
import { type PendingRequest, requestFor } from "@/app/coaching/coachingLogic"
import { Button, Notice, Skeleton, Tag } from "@/components/ui"
import trainerApi from "../api"
import { trainerErrorMessage } from "../errors"
import { formatKstDateTime } from "../format"
import { linkLabels } from "../linkLabels"
import { useAccountResource } from "../useAccountResource"
import deskApi, { type Delivery } from "./deskApi"
import { classifyDeskError, DELIVERY_LABEL, deskErrorMessage, isUnknown } from "./deskModel"

/** Past ones are only for a look at what the member did with them. */
const SHOWN = 5

/** Sends one saved routine straight to a connected member, without a code. The member still decides to save it. */
export function SendRoutine({ accountId, routineFinalId }: { accountId: string; routineFinalId: string }) {
    const links = useAccountResource(accountId, trainerApi.listLinks)
    const labels = useMemo(() => linkLabels(links.data ?? []), [links.data])
    const [linkId, setLinkId] = useState("")
    const selectId = useId()

    if (links.data === null) {
        return links.error ? (
            <Notice tone="danger">
                <p>{trainerErrorMessage("load", links.error)}</p>
                <Button className="mt-2" onClick={links.reload}>
                    회원 다시 불러오기
                </Button>
            </Notice>
        ) : (
            <Skeleton className="h-13 w-full" />
        )
    }
    if (links.data.length === 0) return <p className="text-body-sm text-ink-2">연결된 회원이 생기면 코드 없이 바로 보낼 수 있어요.</p>

    const name = labels.get(linkId)
    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
                <label htmlFor={selectId} className="text-body-sm font-bold text-ink">
                    받을 회원
                </label>
                <select
                    id={selectId}
                    value={name === undefined ? "" : linkId}
                    onChange={(event) => setLinkId(event.target.value)}
                    className="min-h-13 w-full rounded-control border border-rail bg-ground px-4 text-body text-ink hover:border-ink-3"
                >
                    <option value="">회원을 골라 주세요</option>
                    {links.data.map((link) => (
                        <option key={link.linkId} value={link.linkId}>
                            {labels.get(link.linkId)}
                        </option>
                    ))}
                </select>
            </div>
            {name !== undefined && <ToMember key={`${linkId}:${routineFinalId}`} accountId={accountId} linkId={linkId} name={name} routineFinalId={routineFinalId} />}
        </div>
    )
}

function ToMember({ accountId, linkId, name, routineFinalId }: { accountId: string; linkId: string; name: string; routineFinalId: string }) {
    const load = useCallback((id: string) => deskApi.listDeliveries(id, linkId), [linkId])
    const deliveries = useAccountResource(accountId, load)
    const [busy, setBusy] = useState<string | null>(null)
    /** `busy` is known one render later, too late for the second press of a double tap. */
    const running = useRef(false)
    const [message, setMessage] = useState<{ tone: "info" | "danger"; text: string } | null>(null)
    const request = useRef<PendingRequest | null>(null)
    const waiting = deliveries.data?.some((item) => item.routineFinalId === routineFinalId && item.status === "PENDING") ?? false

    const run = async (key: string, change: () => Promise<{ delivery: Delivery; text: string }>) => {
        if (running.current) return
        running.current = true
        setBusy(key)
        setMessage(null)
        try {
            const { delivery, text } = await change()
            deliveries.mutate((rows) => (rows.some(({ id }) => id === delivery.id) ? rows.map((row) => (row.id === delivery.id ? delivery : row)) : [delivery, ...rows]))
            setMessage({ tone: "info", text })
        } catch (cause) {
            const kind = classifyDeskError(cause)
            setMessage({
                tone: "danger",
                text: kind === "limit" ? "이 회원이 아직 확인하지 않은 루틴이 너무 많아요. 보내기를 취소하거나 회원이 확인한 뒤에 보내 주세요." : deskErrorMessage(kind),
            })
            if (kind === "conflict" || isUnknown(kind)) deliveries.reload()
        }
        running.current = false
        setBusy(null)
    }

    const send = () =>
        run("send", async () => {
            // A lost answer is asked about again under the same id, so the member never gets it twice.
            request.current = requestFor(request.current, `${linkId}:${routineFinalId}`)
            const delivery = await deskApi.sendRoutine(accountId, linkId, request.current.requestId, routineFinalId)
            request.current = null
            return { delivery, text: `${name} 님에게 보냈어요. 회원이 확인하고 저장하면 회원 루틴에 들어가요.` }
        })

    // Reading what was sent is also what shows that this server can send at all.
    if (deliveries.data === null) {
        return deliveries.error ? (
            <Notice tone={deliveries.error === "notFound" ? "info" : "danger"}>
                <p>
                    {deliveries.error === "notFound"
                        ? "지금은 이 회원에게 바로 보낼 수 없어요. 아래에서 초대 코드를 만들어 보내 주세요."
                        : trainerErrorMessage("load", deliveries.error)}
                </p>
                {deliveries.error !== "notFound" && (
                    <Button className="mt-2" onClick={deliveries.reload}>
                        다시 불러오기
                    </Button>
                )}
            </Notice>
        ) : (
            <Skeleton className="h-14 w-full" />
        )
    }

    return (
        <div className="flex flex-col gap-3">
            <Button variant="primary" size="lg" block loading={busy === "send"} disabled={waiting || busy !== null} onClick={() => void send()}>
                {name} 님에게 보내기
            </Button>
            {waiting && !message && <p className="text-caption text-ink-2">이미 보낸 루틴이에요. 회원이 아직 확인하지 않았어요.</p>}
            {message && <Notice tone={message.tone}>{message.text}</Notice>}
            {deliveries.data.length > 0 && (
                <ul aria-label={`${name} 님에게 보낸 루틴`} className="flex flex-col divide-y divide-hairline rounded-control bg-ground px-3">
                    {deliveries.data.slice(0, SHOWN).map((item) => {
                        const when = formatKstDateTime(item.sentAt)
                        return (
                            <li key={item.id} className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-body-sm tabular-nums">
                                <span className="text-ink">{when}</span>
                                <span className="text-ink-2">{item.exerciseCount}개 운동</span>
                                <Tag>{DELIVERY_LABEL[item.status]}</Tag>
                                {item.status === "PENDING" && (
                                    <Button
                                        variant="danger-ghost"
                                        className="ml-auto"
                                        loading={busy === item.id}
                                        disabled={busy !== null}
                                        aria-label={`${when}에 보낸 루틴 보내기 취소`}
                                        onClick={() =>
                                            void run(item.id, async () => ({
                                                delivery: await deskApi.withdraw(accountId, linkId, item),
                                                text: "보내기를 취소했어요. 회원에게는 더 보이지 않아요.",
                                            }))
                                        }
                                    >
                                        보내기 취소
                                    </Button>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}
