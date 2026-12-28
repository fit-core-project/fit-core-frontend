import React, { useRef, useState } from "react"
import { BodyComposition } from "@/types/project"
import { useSettingsStore } from "@/store/settingsStore"
import { isDemoMode } from "@/utils/demoMode"
import ReportPhoto from "./ReportPhoto"
import { duplicateMeasurement } from "./bodyCompositionList"
import { NUMERIC_RANGES, validateNumericRange, toDisplayBound } from "@/utils/numericValidation"
import { Button, Notice, Section, TextField } from "@/components/ui"
import {
    BODY_COMPOSITION_RANGES,
    displayBound,
    hasBodyCompositionErrors,
    toKstDateString,
    validateBodyComposition,
} from "./bodyCompositionValidation"
import { toDisplayValues, toStoredValues } from "./bodyCompositionUnits"

function getKstTodayDateString(): string {
    return toKstDateString()
}

type props = {
    onCancel: () => void
    onSave: (formData: BodyComposition) => Promise<void>
    records: BodyComposition[]
    editingIndex?: number
    /** Record being edited (values in kg). Omitted for a new record. */
    initialValue?: BodyComposition
}


export const BodyCompositionEditPage = ({ onCancel, onSave, initialValue, records, editingIndex }: props) => {
    const { weightUnit } = useSettingsStore()
    const scoreEnabled = isDemoMode() || process.env.NEXT_PUBLIC_INBODY_SCORE_ENABLED === "true"
    const [initialDisplay] = useState<Partial<BodyComposition>>(() =>
        initialValue ? toDisplayValues(initialValue, weightUnit) : { measuredAt: getKstTodayDateString() }
    )
    const [formData, setFormData] = useState<Partial<BodyComposition>>(initialDisplay)
    const [submitted, setSubmitted] = useState(false)
    const [saving, setSaving] = useState(false)
    const savingRef = useRef(false)
    const [hasPhoto, setHasPhoto] = useState(false)
    const [confirmed, setConfirmed] = useState(false)
    const stored = toStoredValues(formData, weightUnit, initialValue ? { stored: initialValue, display: initialDisplay } : undefined)
    const formErrors = validateBodyComposition(formData, weightUnit)
    const duplicate = duplicateMeasurement(records, stored, editingIndex)
    const needsConfirmation = (hasPhoto || formData.inBodyScore != null) && !confirmed
    const numericError = (field: "bodyWeightKg" | "skeletalMuscleMassKg" | "bodyFatPct") => {
        const error = validateNumericRange(field, formData[field], weightUnit)
        return error === true ? undefined : error
    }

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value, type } = e.target
        const parsed = type === "number" ? (value === "" ? undefined : Number(value)) : value
        setFormData((prev) => ({ ...prev, [name]: parsed }))
        setConfirmed(false)
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setSubmitted(true)
        if (savingRef.current || hasBodyCompositionErrors(formErrors) || duplicate || needsConfirmation ||
            numericError("bodyWeightKg") || numericError("skeletalMuscleMassKg") || numericError("bodyFatPct")) return
        savingRef.current = true
        setSaving(true)
        try {
            await onSave(stored)
        } finally {
            savingRef.current = false
            setSaving(false)
        }
    }

    return (
        <form noValidate autoComplete="off" onSubmit={handleSubmit} className="w-full min-w-0">
            <fieldset disabled={saving} className="flex min-w-0 flex-col gap-6">
                <Section title={initialValue ? "체성분 기록 수정" : "체성분 기록"}>
                    {scoreEnabled && <ReportPhoto score={formData.inBodyScore}
                        onPhotoChange={(loaded) => { setHasPhoto(loaded); setConfirmed(false) }}
                        onApply={(inBodyScore) => { setFormData((prev) => ({ ...prev, inBodyScore })); setConfirmed(false) }}
                    />}
                    <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                        <div className="col-span-2">
                            <TextField
                                label="측정일"
                                type="date"
                                name="measuredAt"
                                required
                                max={getKstTodayDateString()}
                                value={formData?.measuredAt ?? ""}
                                onChange={handleChange}
                                error={submitted || formData.measuredAt ? formErrors.measuredAt : undefined}
                            />
                        </div>

                        {scoreEnabled && <div className="col-span-2">
                            <TextField label="인바디 점수" optional suffix="점" name="inBodyScore"
                                type="number" inputMode="numeric" min={BODY_COMPOSITION_RANGES.inBodyScore.min}
                                max={BODY_COMPOSITION_RANGES.inBodyScore.max} step={1} value={formData.inBodyScore ?? ""}
                                onChange={handleChange} error={formErrors.inBodyScore}
                                hint="결과지에 있는 점수만 입력하세요. 점수가 없으면 비워 두세요." />
                        </div>}
                        {duplicate && <p role="alert" className="col-span-2 text-body-sm text-danger-ink">{duplicate}</p>}
                        <div className="col-span-2">
                            <TextField
                                label="측정 기기·출처"
                                optional
                                type="text"
                                name="source"
                                value={formData?.source ?? ""}
                                onChange={handleChange}
                                placeholder="예: 인바디, 애플워치"
                            />
                        </div>

                        <TextField
                            label="체중"
                            type="number"
                            inputMode="decimal"
                            suffix={weightUnit}
                            min={toDisplayBound(NUMERIC_RANGES.bodyWeightKg.min, weightUnit)}
                            max={toDisplayBound(NUMERIC_RANGES.bodyWeightKg.max, weightUnit)}
                            step={NUMERIC_RANGES.bodyWeightKg.step}
                            name="bodyWeightKg"
                            value={formData.bodyWeightKg ?? ""}
                            onChange={handleChange}
                            error={numericError("bodyWeightKg")}
                        />

                        <TextField
                            label="골격근량"
                            type="number"
                            inputMode="decimal"
                            suffix={weightUnit}
                            min={toDisplayBound(NUMERIC_RANGES.skeletalMuscleMassKg.min, weightUnit)}
                            max={toDisplayBound(NUMERIC_RANGES.skeletalMuscleMassKg.max, weightUnit)}
                            step={NUMERIC_RANGES.skeletalMuscleMassKg.step}
                            name="skeletalMuscleMassKg"
                            value={formData.skeletalMuscleMassKg ?? ""}
                            onChange={handleChange}
                            error={numericError("skeletalMuscleMassKg")}
                        />

                        <TextField
                            label="체지방량"
                            type="number"
                            inputMode="decimal"
                            suffix={weightUnit}
                            step="0.1"
                            min={displayBound(BODY_COMPOSITION_RANGES.bodyFatMassKg.min, weightUnit)}
                            max={displayBound(BODY_COMPOSITION_RANGES.bodyFatMassKg.max, weightUnit)}
                            name="bodyFatMassKg"
                            value={formData?.bodyFatMassKg ?? ""}
                            onChange={handleChange}
                            error={formErrors.bodyFatMassKg}
                        />

                        <TextField
                            label="체지방률"
                            type="number"
                            inputMode="decimal"
                            suffix="%"
                            min={NUMERIC_RANGES.bodyFatPct.min}
                            max={NUMERIC_RANGES.bodyFatPct.max}
                            step={NUMERIC_RANGES.bodyFatPct.step}
                            name="bodyFatPct"
                            value={formData.bodyFatPct ?? ""}
                            onChange={handleChange}
                            error={numericError("bodyFatPct")}
                        />

                        <TextField
                            label="제지방량"
                            type="number"
                            inputMode="decimal"
                            suffix={weightUnit}
                            step="0.1"
                            min={displayBound(BODY_COMPOSITION_RANGES.fatFreeMassKg.min, weightUnit)}
                            max={displayBound(BODY_COMPOSITION_RANGES.fatFreeMassKg.max, weightUnit)}
                            name="fatFreeMassKg"
                            value={formData?.fatFreeMassKg ?? ""}
                            onChange={handleChange}
                            error={formErrors.fatFreeMassKg}
                        />

                        <TextField
                            label="내장지방 레벨"
                            type="number"
                            inputMode="numeric"
                            min={BODY_COMPOSITION_RANGES.visceralFatLevel.min}
                            max={BODY_COMPOSITION_RANGES.visceralFatLevel.max}
                            step={BODY_COMPOSITION_RANGES.visceralFatLevel.step}
                            name="visceralFatLevel"
                            value={formData?.visceralFatLevel ?? ""}
                            onChange={handleChange}
                            error={formErrors.visceralFatLevel}
                        />

                        <div className="col-span-2">
                            <TextField
                                label="허리엉덩이비율(WHR)"
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min={BODY_COMPOSITION_RANGES.waistHipRatio.min}
                                max={BODY_COMPOSITION_RANGES.waistHipRatio.max}
                                name="waistHipRatio"
                                value={formData?.waistHipRatio ?? ""}
                                onChange={handleChange}
                                error={formErrors.waistHipRatio}
                            />
                        </div>
                    </div>
                </Section>

                {(hasPhoto || formData.inBodyScore != null) && (
                    <label className="flex min-h-12 items-center gap-3 rounded-control bg-tint p-4 text-body-sm font-medium text-ink">
                        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}
                            className="size-5 shrink-0 accent-brand" />
                        측정일과 입력한 수치를 결과지에서 확인했어요.
                    </label>
                )}
                {submitted && needsConfirmation && <p role="alert" className="text-body-sm text-danger-ink">저장 전에 측정일과 수치를 확인해 주세요.</p>}
                {submitted && formErrors.measurements && <Notice tone="danger">{formErrors.measurements}</Notice>}

                <div className="sticky bottom-0 z-10 border-t border-hairline bg-ground pb-4 pt-3">
                    <div className="grid grid-cols-3 gap-2">
                        <Button variant="secondary" size="lg" onClick={onCancel}>
                            취소
                        </Button>
                        <Button type="submit" loading={saving} variant="primary" size="lg" className="col-span-2">
                            저장하기
                        </Button>
                    </div>
                </div>
            </fieldset>
        </form>
    )
}
