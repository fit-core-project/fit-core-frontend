"use client"

import { useId } from "react"

type RadioChoicesProps<T extends string> = {
    legend: string
    options: readonly { value: T; label: string; detail?: string }[]
    value: T | null
    error?: string
    disabled?: boolean
    onChange: (value: T) => void
}

/** Every option says what it opens, which a select would hide until it is chosen. */
export function RadioChoices<T extends string>({ legend, options, value, error, disabled, onChange }: RadioChoicesProps<T>) {
    const id = useId()
    return (
        <fieldset aria-describedby={error ? `${id}-error` : undefined} className="flex min-w-0 flex-col">
            <legend className="mb-1 text-body-sm font-bold text-ink">{legend}</legend>
            {options.map((option) => (
                <div key={option.value} className="flex min-h-11 items-start gap-3 py-2">
                    <input
                        id={`${id}-${option.value}`}
                        type="radio"
                        name={id}
                        checked={option.value === value}
                        disabled={disabled}
                        aria-describedby={option.detail ? `${id}-${option.value}-detail` : undefined}
                        onChange={() => onChange(option.value)}
                        className="mt-0.5 size-5 shrink-0 accent-brand"
                    />
                    <div className="min-w-0 flex-1">
                        <label htmlFor={`${id}-${option.value}`} className="block text-body-sm font-bold text-ink">
                            {option.label}
                        </label>
                        {option.detail && (
                            <p id={`${id}-${option.value}-detail`} className="text-body-sm text-ink-2">
                                {option.detail}
                            </p>
                        )}
                    </div>
                </div>
            ))}
            {error && (
                <p id={`${id}-error`} role="alert" className="mt-1 text-caption text-danger-ink">
                    {error}
                </p>
            )}
        </fieldset>
    )
}
