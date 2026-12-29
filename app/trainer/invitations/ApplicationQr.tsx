"use client"

import { useRef, useState } from "react"
import { Button, Notice, Surface } from "@/components/ui"
import { formatKstDate } from "../format"
import { ConfirmSheet } from "../shared"
import invitationsApi, { type ApplicationQrLink, canInvite } from "./invitationsApi"
import { classifyInvitationError, qrErrorMessage, SHARE_TEXT } from "./invitationsModel"
import { InviteLinkCard, useDropOnLeave } from "./InviteLinkCard"

type Change = "renew" | "remove"

const CONFIRM: Record<Change, { title: string; label: string; note: string }> = {
    renew: { title: "새 QR로 바꿀까요?", label: "바꾸기", note: "지금 QR은 바로 못 쓰게 돼요. 붙여 둔 QR도 새것으로 바꿔 주세요. 이미 들어온 신청은 그대로 남아요." },
    remove: { title: "신청 QR을 없앨까요?", label: "없애기", note: "지금 QR은 바로 못 쓰게 돼요. 이미 들어온 신청은 그대로 남아요." },
}

/** The trainer's standing QR, for a wall or a business card. It is read only when asked for, because it holds a live code. */
export function ApplicationQr({ accountId }: { accountId: string }) {
    /** undefined: not asked yet. null: there is none. Component state only. */
    const [qr, setQr] = useState<ApplicationQrLink | null | undefined>(undefined)
    const [busy, setBusy] = useState(false)
    /** `busy` is known one render later, too late for the second press of a double tap. */
    const running = useRef(false)
    const [asking, setAsking] = useState<Change | null>(null)
    const [error, setError] = useState<string | null>(null)
    useDropOnLeave(() => setQr(undefined))
    if (!canInvite()) return null

    const run = async (request: () => Promise<ApplicationQrLink | null>) => {
        if (running.current) return
        running.current = true
        setBusy(true)
        setError(null)
        try {
            setQr(await request())
        } catch (cause) {
            // What is on screen may have been replaced already.
            setQr(undefined)
            setError(qrErrorMessage(classifyInvitationError(cause)))
        }
        running.current = false
        setBusy(false)
        setAsking(null)
    }
    const change = (kind: Change) =>
        run(async () => {
            if (kind === "renew") return invitationsApi.renewQr(accountId)
            await invitationsApi.removeQr(accountId)
            return null
        })

    return (
        <div className="flex flex-col gap-3">
            {error && <Notice tone="danger">{error}</Notice>}
            {qr ? (
                <InviteLinkCard
                    key={qr.invitationId}
                    title="회원 신청 QR"
                    note={`${formatKstDate(qr.createdAt)}에 만들었어요. 여러 명이 쓸 수 있고, 찍은 사람은 신청만 해요. 연결은 내가 승인해야 돼요.`}
                    url={qr.url}
                    shareText={SHARE_TEXT.APPLICATION}
                    qrOpen
                >
                    <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" disabled={busy} onClick={() => setQr(undefined)}>
                            QR 닫기
                        </Button>
                        <Button variant="ghost" disabled={busy} onClick={() => setAsking("renew")}>
                            새 QR로 바꾸기
                        </Button>
                        <Button variant="danger-ghost" disabled={busy} onClick={() => setAsking("remove")}>
                            QR 없애기
                        </Button>
                    </div>
                </InviteLinkCard>
            ) : (
                <Surface className="flex flex-col gap-4">
                    <p className="text-body-sm text-ink">
                        {qr === null
                            ? "아직 신청 QR이 없어요. 만들면 바꾸거나 없앨 때까지 계속 쓸 수 있어요."
                            : "센터에 붙여 두거나 명함에 넣는 QR이에요. 찍은 사람은 신청만 하고, 연결은 내가 승인해야 돼요."}
                    </p>
                    {qr === null ? (
                        <Button variant="secondary" size="lg" block loading={busy} onClick={() => void change("renew")}>
                            신청 QR 만들기
                        </Button>
                    ) : (
                        <Button variant="secondary" size="lg" block loading={busy} onClick={() => void run(() => invitationsApi.getQr(accountId))}>
                            신청 QR 열기
                        </Button>
                    )}
                </Surface>
            )}
            <ConfirmSheet
                open={asking !== null}
                title={asking ? CONFIRM[asking].title : ""}
                description=""
                confirmLabel={asking ? CONFIRM[asking].label : ""}
                danger={asking === "remove"}
                busy={busy}
                onConfirm={() => asking && void change(asking)}
                onClose={() => {
                    if (!busy) setAsking(null)
                }}
            >
                <p className="text-body-sm text-ink">{asking ? CONFIRM[asking].note : ""}</p>
            </ConfirmSheet>
        </div>
    )
}
