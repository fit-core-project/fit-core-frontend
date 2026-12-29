"use client"

import { useEffect, useRef, useState } from "react"
import { Sparkles, Trash2 } from "lucide-react"
import Link from "next/link"
import { toast } from "sonner"
import { DietSaveCheck, useDietSave, type DietSaveResult } from "@/app/components/DietSaveCheck"
import dietApiClient from "@/lib/api/diet/dietApiClient"
import type { DietLogRequest, DietLogResponse } from "@/types/project"
import { mealLabel } from "@/utils/displayLabels"
import { getKstToday, koreanDay } from "@/utils/date"
import { clearDietDraft, isFormTyped, readFormDraft, writeFormDraft } from "@/utils/dietDraftStorage"
import { dailyTotalsLabel } from "@/utils/nutritionGoal"
import { Button, Notice, Sheet, TextField, ToggleChip } from "@/components/ui"

interface Props {
    onClose: () => void
    onSaved: () => void
    editItem?: DietLogResponse
    defaultDate?: string
}

const MEAL_OPTIONS = ["breakfast", "lunch", "dinner", "snack"] as const

function getKstTime(): string {
    return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(11, 16)
}

function computePreviewKcal(protein: string, carbs: string, fat: string): number | null {
    const p = parseFloat(protein)
    const c = parseFloat(carbs)
    const f = parseFloat(fat)
    if (isNaN(p) && isNaN(c) && isNaN(f)) return null
    return Math.round((isNaN(p) ? 0 : p) * 4 + (isNaN(c) ? 0 : c) * 4 + (isNaN(f) ? 0 : f) * 9)
}

export default function ManualEntryModal({ onClose, onSaved, editItem, defaultDate }: Props) {
    const isEdit = !!editItem
    // Opens only after a tap, so the device may be read on the first render.
    const [kept] = useState(() => (editItem ? null : readFormDraft()))
    const openedFor = defaultDate ?? getKstToday()
    // "오늘" takes up what was typed before midnight, with its own day. A past day the user chose takes only its own.
    const typedBefore = kept && isFormTyped(kept.fields) && (kept.logDate === openedFor || openedFor === getKstToday()) ? kept : null
    const [resumed, setResumed] = useState(typedBefore !== null)
    const [logDate, setLogDate] = useState(editItem?.logDate ?? typedBefore?.logDate ?? openedFor)
    const start = typedBefore?.fields
    const [foodName, setFoodName] = useState(editItem?.foodName ?? start?.foodName ?? "")
    const [mealType, setMealType] = useState(editItem?.mealType ?? start?.mealType ?? "")
    const [loggedAt, setLoggedAt] = useState(() =>
        editItem?.loggedAt ? editItem.loggedAt.slice(11, 16) : (start?.loggedAt ?? getKstTime())
    )
    const [amountRaw, setAmountRaw] = useState(editItem?.amountRaw ?? start?.amountRaw ?? "")
    const [amountG, setAmountG] = useState(editItem?.amountG != null ? String(editItem.amountG) : (start?.amountG ?? ""))
    const [protein, setProtein] = useState(editItem?.proteinG != null ? String(editItem.proteinG) : (start?.protein ?? ""))
    const [carbs, setCarbs] = useState(editItem?.carbsG != null ? String(editItem.carbsG) : (start?.carbs ?? ""))
    const [fat, setFat] = useState(editItem?.fatG != null ? String(editItem.fatG) : (start?.fat ?? ""))
    const [kcal, setKcal] = useState(editItem?.kcal != null ? String(editItem.kcal) : (start?.kcal ?? ""))
    // Edit: macro changes recompute kcal unless the user typed kcal in this edit.
    const [kcalTouched, setKcalTouched] = useState(false)
    const [isEditSaving, setIsSaving] = useState(false)
    const dietSave = useDietSave("form", kept?.unanswered)
    const { unconfirmed } = dietSave
    const isSaving = isEditSaving || dietSave.isSaving
    const [validationMsg, setValidationMsg] = useState("")
    const [confirmOpen, setConfirmOpen] = useState(false)
    const foodNameRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        foodNameRef.current?.focus()
    }, [])

    // A tap beside the sheet closes it, so what was typed stays on the device until it is saved or cleared.
    const wasTyped = useRef(resumed)
    useEffect(() => {
        if (isEdit) return
        const fields = { foodName, mealType, loggedAt, amountRaw, amountG, protein, carbs, fat, kcal }
        if (isFormTyped(fields)) {
            wasTyped.current = true
            writeFormDraft({ fields, logDate })
        } else if (wasTyped.current) {
            wasTyped.current = false
            clearDietDraft("form")
        }
    }, [isEdit, foodName, mealType, loggedAt, amountRaw, amountG, protein, carbs, fat, kcal, logDate])

    const startOver = () => {
        for (const reset of [setFoodName, setMealType, setAmountRaw, setAmountG, setProtein, setCarbs, setFat, setKcal]) reset("")
        setLoggedAt(getKstTime())
        setLogDate(openedFor)
        setResumed(false)
        foodNameRef.current?.focus()
    }

    const previewKcal = computePreviewKcal(protein, carbs, fat)

    const changeMacro = (field: "protein" | "carbs" | "fat", value: string) => {
        const next = { protein, carbs, fat, [field]: value }
        if (field === "protein") setProtein(value)
        else if (field === "carbs") setCarbs(value)
        else setFat(value)
        if (isEdit && !kcalTouched) {
            const recomputed = computePreviewKcal(next.protein, next.carbs, next.fat)
            setKcal(recomputed != null ? String(recomputed) : "")
        }
    }
    const hasMacro = protein !== "" || carbs !== "" || fat !== ""
    const hasKcal = kcal !== ""
    const canSave = foodName.trim() !== "" && (hasMacro || hasKcal)

    const buildReq = (): DietLogRequest => ({
        logDate,
        mealType: mealType || null,
        loggedAt: loggedAt || null,
        foodName: foodName.trim(),
        amountRaw: amountRaw.trim() || null,
        amountG: amountG !== "" ? parseFloat(amountG) : null,
        proteinG: protein !== "" ? parseFloat(protein) : null,
        carbsG: carbs !== "" ? parseFloat(carbs) : null,
        fatG: fat !== "" ? parseFloat(fat) : null,
        kcal: kcal !== "" ? Math.round(parseFloat(kcal)) : null,
        source: "manual",
    })

    const handleSave = async () => {
        if (!foodName.trim()) {
            setValidationMsg("음식 이름을 적어 주세요.")
            return
        }
        if (!hasMacro && !hasKcal) {
            setValidationMsg("탄수화물·단백질·지방이나 칼로리 중 하나는 적어 주세요.")
            return
        }
        setValidationMsg("")
        if (!isEdit) {
            finishCreate(await dietSave.save([buildReq()]))
            return
        }

        // An edit replaces the same row, so sending it again is safe.
        setIsSaving(true)
        try {
            await dietApiClient.update(editItem!.id, buildReq())
            toast.success("식단을 수정했어요.")
            onSaved()
            onClose()
        } catch {
            toast.error("수정하지 못했어요. 잠시 후 다시 시도해 주세요.")
        } finally {
            setIsSaving(false)
        }
    }

    const finishCreate = (result: DietSaveResult) => {
        if (result.kind === "refused") toast.error("저장하지 못했어요. 잠시 후 다시 시도해 주세요.")
        // Also said here, because the form may have been closed while the request was running.
        if (result.kind === "unknown") toast.warning("식단이 저장됐는지 확인하지 못했어요. 식단 기록을 확인해 주세요.")
        if (result.kind !== "saved") return
        toast.success("식단을 저장했어요.")
        onSaved()
        onClose()
    }

    /** The unanswered row may be in the list by now, so the list behind is read again. The question itself stays open. */
    const closeUnconfirmed = () => {
        onSaved()
        onClose()
    }

    const handleDelete = async () => {
        if (!editItem) return
        setIsSaving(true)
        try {
            await dietApiClient.delete(editItem.id)
            toast.success("기록을 삭제했어요.")
            setConfirmOpen(false)
            onSaved()
            onClose()
        } catch {
            toast.error("삭제하지 못했어요. 잠시 후 다시 시도해 주세요.")
        } finally {
            setIsSaving(false)
        }
    }

    const footer = (
        <div className={isEdit ? "grid grid-cols-[auto_1fr] gap-2" : undefined}>
            {isEdit && (
                <Button
                    variant="secondary"
                    icon={<Trash2 className="size-4" aria-hidden />}
                    onClick={() => setConfirmOpen(true)}
                    disabled={isSaving}
                    className="text-danger-ink"
                >
                    삭제
                </Button>
            )}
            <Button variant="primary" size="lg" block loading={isSaving} onClick={handleSave} disabled={!canSave}>
                {isEdit ? "수정 내용 저장" : "식단 저장"}
            </Button>
        </div>
    )

    if (unconfirmed) {
        return (
            <Sheet open onClose={closeUnconfirmed} title="식단 직접 기록">
                <DietSaveCheck
                    unconfirmed={unconfirmed}
                    isSaving={isSaving}
                    onCheck={dietSave.check}
                    onAlreadySaved={() => {
                        dietSave.settle()
                        closeUnconfirmed()
                    }}
                    onSaveAgain={async () => finishCreate(await dietSave.saveAgain())}
                />
            </Sheet>
        )
    }

    return (
        <>
            <Sheet
                open
                onClose={onClose}
                title={isEdit ? "식단 수정" : "식단 직접 기록"}
                description={isEdit ? undefined : "음식 이름과 탄단지 또는 칼로리를 적어 주세요."}
                footer={footer}
            >
                <div className="flex flex-col gap-5">
                    {resumed && (
                        <Notice title="적던 내용을 불러왔어요">
                            {logDate !== openedFor && <p>저장하면 {koreanDay(logDate)} 식단에 남아요.</p>}
                            <Button className="mt-3" onClick={startOver}>
                                지우고 새로 적기
                            </Button>
                        </Notice>
                    )}
                    {!isEdit && (
                        <Link
                            href="/ai_quicklog"
                            className="inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-bold text-ink underline underline-offset-2"
                        >
                            <Sparkles className="size-4" aria-hidden />
                            말로 기록하기
                        </Link>
                    )}

                    <TextField
                        ref={foodNameRef}
                        label="음식 이름"
                        type="text"
                        value={foodName}
                        onChange={(e) => setFoodName(e.target.value)}
                        placeholder="예: 닭가슴살 샐러드"
                        autoComplete="off"
                    />

                    <fieldset className="flex flex-col gap-1.5">
                        <legend className="mb-1.5 text-body-sm font-medium text-ink">
                            끼니<span className="ml-1 font-normal text-ink-2">(선택)</span>
                        </legend>
                        <div className="grid grid-cols-4 gap-2">
                            {MEAL_OPTIONS.map((code) => (
                                <ToggleChip
                                    key={code}
                                    pressed={mealType === code}
                                    onClick={() => setMealType(mealType === code ? "" : code)}
                                >
                                    {mealLabel(code)}
                                </ToggleChip>
                            ))}
                        </div>
                    </fieldset>

                    <TextField label="먹은 시간" optional type="time" value={loggedAt} onChange={(e) => setLoggedAt(e.target.value)} />

                    <div className="grid grid-cols-2 gap-3">
                        <TextField
                            label="양"
                            optional
                            type="text"
                            value={amountRaw}
                            onChange={(e) => setAmountRaw(e.target.value)}
                            placeholder="예: 1공기"
                        />
                        <TextField
                            label="무게"
                            optional
                            type="number"
                            inputMode="decimal"
                            suffix="g"
                            value={amountG}
                            onChange={(e) => setAmountG(e.target.value)}
                            placeholder="200"
                            min={0}
                            max={5000}
                            step={0.1}
                        />
                    </div>

                    <fieldset className="flex flex-col gap-3">
                        <legend className="mb-1.5 text-body-sm font-medium text-ink">
                            탄단지<span className="ml-1 font-normal text-ink-2">(선택)</span>
                        </legend>
                        <div className="grid grid-cols-3 gap-2">
                            <TextField
                                label="탄수화물"
                                type="number"
                                inputMode="decimal"
                                suffix="g"
                                value={carbs}
                                onChange={(e) => changeMacro("carbs", e.target.value)}
                                placeholder="0"
                                min={0}
                                max={1000}
                                step={0.1}
                            />
                            <TextField
                                label="단백질"
                                type="number"
                                inputMode="decimal"
                                suffix="g"
                                value={protein}
                                onChange={(e) => changeMacro("protein", e.target.value)}
                                placeholder="0"
                                min={0}
                                max={1000}
                                step={0.1}
                            />
                            <TextField
                                label="지방"
                                type="number"
                                inputMode="decimal"
                                suffix="g"
                                value={fat}
                                onChange={(e) => changeMacro("fat", e.target.value)}
                                placeholder="0"
                                min={0}
                                max={1000}
                                step={0.1}
                            />
                        </div>
                        {previewKcal !== null && (
                            <p className="text-caption text-ink-2" aria-live="polite">
                                탄단지로 계산하면 <span className="font-bold tabular-nums text-ink">{previewKcal.toLocaleString()} kcal</span>예요.
                            </p>
                        )}
                    </fieldset>

                    <TextField
                        label="칼로리"
                        optional
                        type="number"
                        inputMode="decimal"
                        suffix="kcal"
                        value={kcal}
                        onChange={(e) => {
                            setKcal(e.target.value)
                            setKcalTouched(true)
                        }}
                        placeholder="예: 350"
                        min={0}
                        max={5000}
                        hint={
                            isEdit && !kcalTouched
                                ? "탄단지를 바꾸면 칼로리를 다시 계산해요. 직접 적으면 이 값을 써요."
                                : "비워 두면 탄단지로 계산해요. 적으면 이 값을 먼저 써요."
                        }
                    />

                    {validationMsg && (
                        <p role="alert" className="text-body-sm text-danger-ink">
                            {validationMsg}
                        </p>
                    )}
                </div>
            </Sheet>

            {isEdit && (
                <Sheet
                    open={confirmOpen}
                    onClose={() => setConfirmOpen(false)}
                    title="이 기록을 삭제할까요?"
                    description={`${editItem!.foodName} 기록을 지우면 되돌릴 수 없어요.`}
                    footer={
                        <div className="grid grid-cols-2 gap-2">
                            <Button variant="secondary" size="lg" onClick={() => setConfirmOpen(false)} disabled={isSaving}>
                                취소
                            </Button>
                            <Button variant="danger" size="lg" loading={isSaving} onClick={handleDelete}>
                                삭제
                            </Button>
                        </div>
                    }
                >
                    <p className="text-body-sm text-ink-2">{dailyTotalsLabel(editItem!.logDate, getKstToday())}에서도 빠져요.</p>
                </Sheet>
            )}
        </>
    )
}
