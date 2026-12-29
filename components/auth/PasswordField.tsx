"use client"

import { useState, type ComponentProps } from "react"
import { TextField } from "@/components/ui"

type Props = Omit<ComponentProps<typeof TextField>, "type" | "suffix"> & {
    /** Tells a password manager whether to fill in the saved one or to offer a new one. */
    autoComplete: "current-password" | "new-password"
}

export default function PasswordField(props: Props) {
    const [shown, setShown] = useState(false)

    return (
        <div className="flex flex-col">
            <TextField {...props} type={shown ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <label className="flex min-h-11 items-center gap-2 self-start text-body-sm text-ink-2">
                <input type="checkbox" className="size-5 accent-brand" checked={shown} onChange={(event) => setShown(event.target.checked)} />
                비밀번호 표시
            </label>
        </div>
    )
}
