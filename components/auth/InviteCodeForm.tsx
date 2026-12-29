"use client"

import { useRef, useState, type FormEvent } from "react"
import { Button, TextField } from "@/components/ui"
import { codeFromInput, holdInvite } from "@/lib/invite/inviteCode"

/** For a link that did not open by itself: the whole message, the link or only the code can be pasted. */
export default function InviteCodeForm({ submitLabel = "초대 확인" }: { submitLabel?: string }) {
    const [value, setValue] = useState("")
    const [error, setError] = useState<string>()
    const field = useRef<HTMLInputElement>(null)

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const code = codeFromInput(value)
        if (!code) {
            setError(value.trim() ? "초대 코드를 찾지 못했어요. 받은 메시지에서 링크 전체를 복사해 붙여 넣어 주세요." : "받은 초대 링크나 코드를 붙여 넣어 주세요.")
            field.current?.focus()
            return
        }
        setValue("")
        setError(undefined)
        holdInvite(code)
    }

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
            <TextField
                ref={field}
                label="초대 링크 또는 코드"
                hint="받은 메시지를 통째로 붙여 넣어도 돼요."
                error={error}
                value={value}
                onChange={(event) => {
                    setValue(event.target.value)
                    setError(undefined)
                }}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
            />
            <Button type="submit" variant="primary" size="lg" block>
                {submitLabel}
            </Button>
        </form>
    )
}
