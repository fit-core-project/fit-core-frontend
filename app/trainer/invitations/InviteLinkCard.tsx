"use client"

import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react"
import { Copy, QrCode, Share2 } from "lucide-react"
import { Button, Skeleton } from "@/components/ui"
import { copyText } from "../format"
import { canShare, shareLink } from "./invitationsModel"

/** The back/forward cache would bring a link back on screen. Not every page that shows this card remounts by itself. */
export function useDropOnLeave(drop: () => void) {
    const latest = useRef(drop)
    useEffect(() => {
        latest.current = drop
    }, [drop])
    useEffect(() => {
        const onPageHide = (event: PageTransitionEvent) => {
            if (event.persisted) latest.current()
        }
        window.addEventListener("pagehide", onPageHide)
        return () => window.removeEventListener("pagehide", onPageHide)
    }, [])
}

/** One link to hand over: through an app of the phone, by copying, or as a QR for somebody standing here. */
export function InviteLinkCard({
    title,
    note,
    url,
    shareText,
    qrOpen = false,
    children,
}: {
    title: string
    note: string
    /** Holds the raw code. */
    url: string
    shareText: string
    qrOpen?: boolean
    children?: ReactNode
}) {
    const ref = useRef<HTMLDivElement>(null)
    const [message, setMessage] = useState("")
    const [qr, setQr] = useState(qrOpen)
    const sharing = canShare()

    // It appears above the button that made it.
    useEffect(() => {
        ref.current?.focus()
    }, [])

    const copy = async () =>
        setMessage((await copyText(url)) ? "링크를 복사했어요. 보낼 사람에게만 붙여 넣어 주세요." : "복사하지 못했어요. 링크를 길게 눌러 직접 복사해 주세요.")

    const share = async () => {
        const result = await shareLink(url, shareText)
        if (result === "unavailable") await copy()
        else setMessage(result === "opened" ? "공유 창에서 고른 앱으로 넘겼어요. 메시지가 갔는지는 그 앱에서 확인해 주세요." : "")
    }

    return (
        <div ref={ref} tabIndex={-1} role="group" aria-label={title} className="flex flex-col gap-3 rounded-panel border border-brand bg-tint p-4 sm:p-5">
            <div>
                <h3 className="text-body font-bold text-ink">{title}</h3>
                <p className="mt-0.5 text-body-sm text-ink tabular-nums">{note}</p>
            </div>
            <p translate="no" className="rounded-control bg-ground px-3 py-2.5 font-mono text-body-sm break-all text-ink select-all">
                {url}
            </p>
            {sharing && (
                <Button variant="primary" size="lg" block icon={<Share2 className="size-4" aria-hidden />} onClick={() => void share()}>
                    카카오톡 등으로 공유
                </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
                <Button variant={sharing ? "secondary" : "primary"} icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
                    링크 복사
                </Button>
                <Button variant="secondary" icon={<QrCode className="size-4" aria-hidden />} aria-expanded={qr} onClick={() => setQr(!qr)}>
                    {qr ? "QR 숨기기" : "QR 보기"}
                </Button>
            </div>
            {qr && <QrImage url={url} label={title.endsWith("QR") ? `${title} 코드` : `${title} QR 코드`} />}
            <p role="status" className="min-h-5 text-body-sm font-medium text-ink">
                {message}
            </p>
            {children}
        </div>
    )
}

function QrImage({ url, label }: { url: string; label: string }) {
    const [Loaded, setLoaded] = useState<ComponentType<{ url: string; label: string }> | null>(null)
    const [failed, setFailed] = useState(false)

    useEffect(() => {
        let live = true
        import("./InviteQr").then(
            (file) => {
                if (live) setLoaded(() => file.default)
            },
            () => {
                if (live) setFailed(true)
            },
        )
        return () => {
            live = false
        }
    }, [])

    if (failed) {
        return (
            <p role="alert" className="text-body-sm text-danger-ink">
                QR을 그리지 못했어요. 링크를 복사해서 보내 주세요.
            </p>
        )
    }
    return (
        <div className="flex flex-col items-center gap-2 rounded-control bg-white p-3">
            {Loaded ? <Loaded url={url} label={label} /> : <Skeleton className="aspect-square w-full max-w-60" />}
            <p className="text-center text-caption text-ink-2">상대가 휴대폰 카메라로 찍으면 바로 열려요.</p>
        </div>
    )
}
