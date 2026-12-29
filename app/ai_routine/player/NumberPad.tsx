"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Delete } from "lucide-react"
import { Button, Sheet } from "@/components/ui"
import { acceptDigits } from "@/utils/numberEntry"
import type { RouteLine } from "@/utils/routeLine"

export interface NumberPreset {
    label: string
    text: string
}

type NumberPadProps = {
    title: string
    unit: string
    initial: string
    decimals: number
    hint?: string
    presets?: NumberPreset[]
    line: RouteLine
    /** Returns what is wrong with the number, or null after taking it over. */
    onApply: (text: string) => string | null
    onClose: () => void
}

const KEY =
    "inline-flex min-h-14 items-center justify-center rounded-control bg-surface text-title font-bold tabular-nums text-ink transition-colors duration-150 hover:bg-tint active:bg-hairline"

/**
 * Large keys for one hand. The phone keyboard stays closed (inputMode none), and a hardware keyboard types into the same
 * field. The first key replaces the number that was there.
 */
export function NumberPad({ title, unit, initial, decimals, hint, presets = [], line, onApply, onClose }: NumberPadProps) {
    const [text, setText] = useState(initial)
    const [replaceNext, setReplaceNext] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const messageId = useId()

    // After the dialog opened, which moves the focus to its first button.
    useEffect(() => inputRef.current?.focus(), [])

    const change = (value: string) => {
        const accepted = acceptDigits(value, decimals)
        if (accepted === null) return
        setText(accepted)
        setReplaceNext(false)
        setError(null)
    }
    const press = (key: string) => change(replaceNext ? (key === "." ? "0." : key) : key === "." && text === "" ? "0." : text + key)
    const apply = () => {
        const problem = onApply(text)
        setError(problem)
        if (problem === null) onClose()
    }

    return (
        <Sheet
            open
            onClose={onClose}
            title={title}
            footer={
                <Button variant="primary" size="lg" block line={line} onClick={apply}>
                    적용
                </Button>
            }
        >
            <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                    event.preventDefault()
                    apply()
                }}
            >
                <div className="flex items-baseline justify-center gap-1 border-b-2 border-brand pb-2">
                    <input
                        ref={inputRef}
                        aria-label={`${title} (${unit})`}
                        aria-describedby={error || hint ? messageId : undefined}
                        aria-invalid={error ? true : undefined}
                        inputMode="none"
                        autoComplete="off"
                        value={text}
                        onChange={(event) => change(event.target.value)}
                        onFocus={(event) => event.currentTarget.select()}
                        className="w-[4.5ch] min-w-0 bg-transparent text-right text-[3rem] leading-none font-extrabold tracking-tight tabular-nums text-ink outline-none"
                    />
                    <span className="text-title-sm font-semibold text-ink-2">{unit}</span>
                </div>
                {error ? (
                    <p id={messageId} role="alert" className="text-center text-body-sm text-danger-ink">
                        {error}
                    </p>
                ) : (
                    hint && (
                        <p id={messageId} className="text-center text-body-sm text-ink-2">
                            {hint}
                        </p>
                    )
                )}
                {presets.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-2">
                        {presets.map((preset) => (
                            <Button
                                key={preset.label}
                                onClick={() => {
                                    change(preset.text)
                                    setReplaceNext(true)
                                }}
                            >
                                {preset.label}
                            </Button>
                        ))}
                    </div>
                )}
                <div className="grid grid-cols-3 gap-2">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((key) => (
                        <button key={key} type="button" className={KEY} onClick={() => press(key)}>
                            {key}
                        </button>
                    ))}
                    {decimals > 0 ? (
                        <button type="button" className={KEY} aria-label="소수점" onClick={() => press(".")}>
                            .
                        </button>
                    ) : (
                        <span aria-hidden />
                    )}
                    <button type="button" className={KEY} onClick={() => press("0")}>
                        0
                    </button>
                    <button type="button" className={KEY} aria-label="한 글자 지우기" onClick={() => change(replaceNext ? "" : text.slice(0, -1))}>
                        <Delete className="size-6" aria-hidden />
                    </button>
                </div>
            </form>
        </Sheet>
    )
}
