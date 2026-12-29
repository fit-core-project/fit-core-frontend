"use client"

import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react"
import { Button, Notice, Surface, TextAreaField, TextField } from "@/components/ui"
import { withLoadUnit } from "@/utils/loadUnit"
import type { PrescriptionBody, SharedEquipment } from "./weightApi"
import { checkForm, DELOAD_PERCENT, formatKg, type FormErrors, type FormValues, NOTE_MAX } from "./weightModel"

type TextKey = Exclude<keyof FormValues, "fixed">

/** The server's copy compared with `base`: untouched, changed by someone else, or already what is typed here. */
export type ServerCopy = "same" | "changed" | "saved"

export interface PrescriptionFormProps {
    memberName: string
    exerciseName: string
    values: FormValues
    /** What the server had when the form was opened, or null when there was nothing yet. */
    base: PrescriptionBody | null
    server: ServerCopy
    /** Machines the member shared for this exercise. */
    equipment: readonly SharedEquipment[]
    today: string
    busy: boolean
    onChange: (values: FormValues) => void
    onSave: (body: PrescriptionBody) => void
    onCancel: () => void
}

/** The values belong to the parent, because the form leaves the screen while access is being confirmed. */
export function PrescriptionForm({ memberName, exerciseName, values, base, server, equipment, today, busy, onChange, onSave, onCancel }: PrescriptionFormProps) {
    const heading = useRef<HTMLHeadingElement>(null)
    const [attempted, setAttempted] = useState(false)
    const checked = checkForm(values, base, today)
    const errors: FormErrors = (attempted && checked.errors) || {}

    // The button that opened the form is gone.
    useEffect(() => {
        heading.current?.focus()
    }, [])

    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (busy) return
        setAttempted(true)
        if (checked.body) onSave(checked.body)
    }
    const field = (key: TextKey): ComponentProps<"input"> & { error?: string } => ({
        value: values[key],
        error: errors[key],
        readOnly: busy,
        autoComplete: "off",
        onChange: (event) => onChange({ ...values, [key]: event.target.value }),
    })

    return (
        <Surface>
            <form noValidate className="flex flex-col gap-5" onSubmit={submit}>
                <div>
                    <h3 ref={heading} tabIndex={-1} className="text-title-sm font-bold break-words text-ink outline-none">
                        {exerciseName}
                    </h3>
                    <p className="mt-0.5 text-body-sm break-words text-ink-2">{memberName} 회원에게만 적용돼요. 비워 둔 항목은 정하지 않은 것으로 저장돼요.</p>
                </div>

                {server === "changed" && (
                    <Notice title="편집하는 동안 이 처방이 바뀌었어요">
                        저장하면 바뀐 내용 대신 지금 적은 내용으로 덮어써요. 바뀐 내용을 보려면 취소하고 목록을 확인하세요.
                    </Notice>
                )}
                {server === "saved" && <Notice title="적은 내용이 이미 저장돼 있어요">다시 저장하지 않아도 돼요. 취소를 누르면 처방 목록으로 돌아가요.</Notice>}

                <fieldset className="flex min-w-0 flex-col gap-3">
                    <legend className="mb-2 text-body font-bold text-ink">무게</legend>
                    <div className="grid grid-cols-2 gap-3">
                        <TextField label="처방 무게" optional suffix="kg" inputMode="decimal" {...field("weightKg")} />
                        <TextField label="상한 무게" optional suffix="kg" inputMode="decimal" {...field("maxWeightKg")} />
                    </div>
                    <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                        <input
                            type="checkbox"
                            className="size-5 shrink-0 accent-[var(--color-brand)]"
                            checked={values.fixed}
                            disabled={busy}
                            onChange={(event) => onChange({ ...values, fixed: event.target.checked })}
                        />
                        처방 무게로 고정하기
                    </label>
                    <p className="text-caption text-ink-2">고정하지 않고 상한도 비우면, 앱은 처방 무게보다 무겁게 추천하지 않아요.</p>
                    <TextField label="무게를 바꾸는 단위" optional suffix="kg" hint="한 번에 올리거나 내릴 무게예요." inputMode="decimal" {...field("unitKg")} />
                    {equipment.length > 0 && (
                        <ul className="flex flex-col gap-1.5 rounded-control bg-surface p-3 text-body-sm text-ink-2">
                            {equipment.map((item) => (
                                <li key={item.id} className="break-words tabular-nums">
                                    <span className="font-bold text-ink">{equipmentName(item)}</span> {equipmentWeights(item)}
                                </li>
                            ))}
                        </ul>
                    )}
                    <p className="text-caption text-ink-2">덤벨처럼 양손에 드는 운동은 한 손 기준인지 메모에 적어 주세요.</p>
                </fieldset>

                <fieldset className="flex min-w-0 flex-col gap-3">
                    <legend className="mb-2 text-body font-bold text-ink">횟수와 강도</legend>
                    <div className="grid grid-cols-2 gap-3">
                        <TextField label="최소 횟수" optional suffix="회" inputMode="numeric" {...field("minReps")} />
                        <TextField label="최대 횟수" optional suffix="회" inputMode="numeric" {...field("maxReps")} />
                    </div>
                    <TextField
                        label="목표 RIR"
                        optional
                        suffix="회"
                        hint="세트를 마칠 때 더 할 수 있게 남겨 둘 횟수예요."
                        inputMode="decimal"
                        {...field("targetRir")}
                    />
                </fieldset>

                <fieldset className="flex min-w-0 flex-col gap-3">
                    <legend className="mb-2 text-body font-bold text-ink">디로드</legend>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <TextField label="디로드 끝나는 날" optional type="date" min={today} {...field("deloadUntil")} />
                        <TextField label={DELOAD_PERCENT.label} optional suffix="%" inputMode="decimal" {...field("deloadPercent")} />
                    </div>
                    <p className="text-caption text-ink-2">끝나는 날까지 앱의 추천 무게를 이만큼 줄여요. 고정한 무게도 함께 줄어요.</p>
                </fieldset>

                <TextAreaField
                    label="메모"
                    optional
                    hint="회원에게 그대로 보여요. 진단이나 치료에 관한 내용은 적지 마세요."
                    error={errors.note}
                    value={values.note}
                    maxLength={NOTE_MAX}
                    readOnly={busy}
                    onChange={(event) => onChange({ ...values, note: event.target.value })}
                />

                {errors.form && <Notice tone="danger">{errors.form}</Notice>}
                {attempted && checked.errors && !errors.form && (
                    <p role="alert" className="text-body-sm text-danger-ink">
                        표시된 항목을 고쳐 주세요.
                    </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                    <Button size="lg" disabled={busy} onClick={onCancel}>
                        취소
                    </Button>
                    <Button type="submit" variant="primary" size="lg" loading={busy}>
                        처방 저장
                    </Button>
                </div>
            </form>
        </Surface>
    )
}

export const equipmentName = ({ gymName, alias }: SharedEquipment): string => [gymName, alias].filter(Boolean).join(" · ") || "이름 없는 장비"

export function equipmentWeights({ weightsKg, unit, unitKg }: SharedEquipment): string {
    if (weightsKg.length > 0) return withLoadUnit(weightsKg.map((weight) => formatKg(weight)).join(", "), unit)
    return unitKg === null ? "무게 정보 없음" : withLoadUnit(`${formatKg(unitKg)} 단위`, unit)
}
