"use client"

import { useState, type FormEvent } from "react"
import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import type { Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { Button, Notice, TextField } from "@/components/ui"
import { useStaffWrite } from "@/hooks/useStaffWrite"
import { accessFailureMessage, readCode } from "@/lib/api/staff/delegationAccessApi"

type CodeFormProps<T> = {
    submitLabel: string
    request: (code: string) => Promise<T>
    onDone: (value: T) => void
    /** Return true when the caller shows this failure itself. */
    onFailed?: (error: TrainerAdminError) => boolean
}

/** Six digits from the authenticator app. A code is good for one try, so the field is emptied whatever became of it. */
export function CodeForm<T>({ submitLabel, request, onDone, onFailed }: CodeFormProps<T>) {
    const { busy, send } = useStaffWrite()
    const [text, setText] = useState("")
    const [error, setError] = useState<string>()
    const [failure, setFailure] = useState<Message | null>(null)

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        const code = readCode(text)
        if (!code) return setError("숫자 6자리를 입력하세요.")
        setFailure(null)
        const sent = await send(() => request(code))
        if (!sent) return
        setText("")
        if (sent.ok) onDone(sent.value)
        else if (!onFailed?.(sent.error)) setFailure(accessFailureMessage(sent.error))
    }

    return (
        <form onSubmit={submit} noValidate className="flex max-w-sm flex-col gap-4">
            {failure && (
                <Notice tone="danger" title={failure.title}>
                    <p>{failure.body}</p>
                </Notice>
            )}
            <TextField
                label="인증 코드 6자리"
                value={text}
                error={error}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                className="font-mono tabular-nums tracking-[0.2em]"
                onChange={(event) => {
                    setText(event.target.value)
                    setError(undefined)
                }}
            />
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
                {submitLabel}
            </Button>
        </form>
    )
}
