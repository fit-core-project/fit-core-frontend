"use client"

import { useState } from "react"
import { Button, Notice } from "@/components/ui"
import ShareContentView from "./ShareContentView"
import type { SharePreview } from "./sharesApi"
import { ITEM_LABEL } from "./shareText"

type ApprovalFormProps = {
    alias: string
    preview: SharePreview
    busy: boolean
    error: string | null
    onApprove: () => void
}

/** Approval of a single record. Mount it with key={preview.previewHash} so every preview needs its own check. */
export default function ApprovalForm({ alias, preview, busy, error, onApprove }: ApprovalFormProps) {
    const [checked, setChecked] = useState(false)

    return (
        <div className="flex flex-col gap-4">
            <p className="text-body-sm text-ink-2">{alias} 트레이너에게 아래 내용이 그대로 보여요.</p>
            <ShareContentView content={preview.content} />
            {preview.itemType === "DIET" && (
                <p className="text-caption text-ink-2">
                    음식 이름은 내가 적은 그대로 보여요. 알리고 싶지 않은 내용이 있으면 공유하지 마세요.
                </p>
            )}
            {error && <Notice tone="danger">{error}</Notice>}
            <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={checked}
                    disabled={busy}
                    onChange={(event) => setChecked(event.target.checked)}
                />
                이 {ITEM_LABEL[preview.itemType]} 하나를 {preview.shareDays}일 동안 공유하는 데 동의해요.
            </label>
            <Button variant="primary" size="lg" block disabled={!checked} loading={busy} onClick={onApprove}>
                이 항목 공유하기
            </Button>
        </div>
    )
}
