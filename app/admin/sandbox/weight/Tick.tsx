interface TickProps {
    label: string
    checked: boolean
    disabled?: boolean
    onChange: (checked: boolean) => void
}

export function Tick({ label, checked, disabled, onChange }: TickProps) {
    return (
        <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
            <input
                type="checkbox"
                className="size-5 shrink-0 accent-brand"
                checked={checked}
                disabled={disabled}
                onChange={(event) => onChange(event.target.checked)}
            />
            {label}
        </label>
    )
}
