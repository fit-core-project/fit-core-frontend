"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Copy, Share2 } from "lucide-react"
import { copyText } from "@/app/trainer/format"
import { Button } from "@/components/ui"

type OneTimeSecretProps = {
    label: string
    /** Comes from component state and goes nowhere else: no storage, URL, toast or log. */
    value: string
    copyLabel: string
    closeLabel: string
    onClose: () => void
    children: ReactNode
}

const canShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function"

/**
 * A link the server gives out once. Closing it is the last time anybody sees it, so the button says that. Nothing is sent
 * from here: sharing opens the phone's own menu, and the person picks who gets it.
 */
export function OneTimeSecret({ label, value, copyLabel, closeLabel, onClose, children }: OneTimeSecretProps) {
    const ref = useRef<HTMLDivElement>(null)
    const [copied, setCopied] = useState<boolean | null>(null)

    useEffect(() => ref.current?.focus(), [])

    return (
        <div ref={ref} tabIndex={-1} role="group" aria-label={label} className="flex flex-col gap-3 rounded-panel border border-brand bg-tint p-4 sm:p-5">
            <p className="text-body font-bold text-ink">{label}</p>
            <div className="text-body-sm text-ink">{children}</div>
            <p translate="no" className="rounded-control bg-ground px-4 py-3 font-mono text-body-sm break-all text-ink select-all">
                {value}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                    variant="primary"
                    size="lg"
                    className="sm:flex-1"
                    icon={<Copy className="size-4" aria-hidden />}
                    onClick={() => void copyText(value).then(setCopied)}
                >
                    {copyLabel}
                </Button>
                {canShare() && (
                    <Button
                        size="lg"
                        className="sm:flex-1"
                        icon={<Share2 className="size-4" aria-hidden />}
                        // Closing the menu without choosing anybody rejects too. That is not a failure to report.
                        onClick={() => void navigator.share({ text: value }).catch(() => {})}
                    >
                        공유하기
                    </Button>
                )}
                <Button variant="ghost" size="lg" className="sm:flex-1" onClick={onClose}>
                    {closeLabel}
                </Button>
            </div>
            <p role="status" className="min-h-5 text-body-sm font-medium text-ink">
                {copied === null ? "" : copied ? "복사했어요." : "복사하지 못했어요. 길게 눌러 직접 복사해 주세요."}
            </p>
        </div>
    )
}
