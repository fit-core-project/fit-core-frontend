import type { ExerciseCatalogItem } from "@/services/mockDataFactory"
import type { LoadUnit } from "@/types/routine"
import { muscleLabel } from "@/utils/displayLabels"
import { displayToKg, validateNumericRange } from "@/utils/numericValidation"

export type WeightUnit = "kg" | "lbs"

/** One piece of equipment in one gym, for one exercise. The server keeps no gym of its own: it is only this name. */
export interface Equipment {
    id: string
    gymName: string
    alias: string
    exerciseId: string
    /** What `unitKg` and `weightsKg` count. Rows from before there was a choice have none, which means KG. */
    unit?: LoadUnit
    /** The smallest step the weight can change by. Null when the server has none. */
    unitKg: number | null
    /** Ascending, without duplicates. */
    weightsKg: number[]
    /** The one used for its exercise. At most one per exercise. */
    selected: boolean
    sharedWithTrainer: boolean
}

/** Without `selected` the server decides: a new one is not in use, and an existing one stays as it is. */
export type EquipmentWrite = Omit<Equipment, "id" | "selected"> & { selected?: boolean }

/** What the member fills in. Selection and sharing are separate decisions with their own controls. */
export type EquipmentFields = Omit<EquipmentWrite, "selected" | "sharedWithTrainer">

/* The server's limits (WEIGHT-gym.md). It rounds weights to two decimals, as `toStoredKg` does. */
export const NAME_MAX_LENGTH = 100
export const MAX_WEIGHTS = 200
export const MAX_EQUIPMENT = 200

/* ---------- weights ---------- */

const round = (value: number, digits: number) => Number(value.toFixed(digits))

/** Finer than any plate, and coarse enough that a value typed in lbs is shown again exactly as typed. */
const toStoredKg = (value: number, unit: WeightUnit) => round(displayToKg(value, unit), 2)

/** Half of the last stored digit, in lbs. */
const LBS_ROUNDING = 0.012

export function fromKg(kg: number, unit: WeightUnit): number {
    if (unit === "kg") return round(kg, 2)
    const lbs = kg / displayToKg(1, "lbs")
    // Plates come in quarters. 1.25 lbs is stored as 0.57kg, which would otherwise come back as 1.26.
    const quarter = Math.round(lbs * 4) / 4
    return Math.abs(lbs - quarter) <= LBS_ROUNDING ? quarter : round(lbs, 1)
}

export const formatWeight = (kg: number, unit: WeightUnit): string => `${fromKg(kg, unit)}${unit}`

/** What was typed, and what it means. The kg stays when only the shown unit changes, so nothing drifts. */
export interface WeightInput {
    text: string
    /** Null for an empty field and for anything that is not a usable weight. */
    kg: number | null
}

export const EMPTY_INPUT: WeightInput = { text: "", kg: null }

export function typedWeight(text: string, unit: WeightUnit): WeightInput {
    const value = text.trim() === "" ? NaN : Number(text)
    if (!Number.isFinite(value) || validateNumericRange("weightKg", value, unit) !== true) return { text, kg: null }
    return { text, kg: toStoredKg(value, unit) }
}

export const knownWeight = (kg: number | null, unit: WeightUnit): WeightInput =>
    kg === null ? EMPTY_INPUT : { text: String(fromKg(kg, unit)), kg }

/** The same weight in another unit. Text that is no weight stays as it is, for the member to correct. */
export const inUnit = (input: WeightInput, unit: WeightUnit): WeightInput => (input.kg === null ? input : knownWeight(input.kg, unit))

export const mergeWeights = (...lists: readonly number[][]): number[] => [...new Set(lists.flat())].sort((a, b) => a - b)

export type WeightRange = { ok: true; weightsKg: number[] } | { ok: false; message: string }

/**
 * Every weight from the lightest to the heaviest. Counted in the unit on the equipment: stepping in rounded kg would drift
 * away from the numbers printed on it. The heaviest one is always included, because the member says it is there.
 */
export function weightRange(from: string, to: string, step: string, unit: WeightUnit): WeightRange {
    const inputs = [from, to, step].map((text) => typedWeight(text, unit))
    if (inputs.some((input) => input.kg === null)) return { ok: false, message: "시작 중량, 끝 중량, 간격을 모두 0보다 크게 적어 주세요. 500kg까지 쓸 수 있어요." }
    const [first, last, gap] = [from, to, step].map(Number)
    if (first > last) return { ok: false, message: "끝 중량은 시작 중량보다 무거워야 해요." }
    const steps = Math.floor((last - first) / gap + 1e-9)
    if (steps + 1 > MAX_WEIGHTS) return { ok: false, message: `한 장비에 중량은 ${MAX_WEIGHTS}개까지 넣을 수 있어요. 간격을 넓혀 주세요.` }
    const values = Array.from({ length: steps + 1 }, (_, i) => toStoredKg(round(first + gap * i, 4), unit))
    return { ok: true, weightsKg: mergeWeights(values, [toStoredKg(last, unit)]) }
}

/** "5–100kg · 20개 · 5kg 단위" */
export function weightsSummary({ weightsKg, unitKg }: Pick<Equipment, "weightsKg" | "unitKg">, unit: WeightUnit): string {
    const step = unitKg === null ? [] : [`${formatWeight(unitKg, unit)} 단위`]
    if (weightsKg.length === 0) return ["중량 목록 없음", ...step].join(" · ")
    const last = weightsKg[weightsKg.length - 1]
    const span = weightsKg.length === 1 ? formatWeight(last, unit) : `${fromKg(weightsKg[0], unit)}–${formatWeight(last, unit)}`
    return [span, `${weightsKg.length}개`, ...step].join(" · ")
}

/* ---------- exercises ---------- */

export interface Exercise {
    id: string
    name: string
    /** Everything it can be found by, in lower case. */
    keywords: string
    primaryMuscle: string
    equipment: string
}

/** Rows without an id or a name cannot be picked, and one of them must not hide the others. */
export function toExercises(catalog: unknown): Exercise[] {
    if (!Array.isArray(catalog)) throw new Error("[Equipment] unexpected exercise catalog")
    return (catalog as (Partial<ExerciseCatalogItem> | null)[]).flatMap((item) => {
        const id = item?.id === undefined || item.id === null ? "" : String(item.id)
        const name = item?.nameKr?.trim() || item?.nameEn?.trim()
        if (!item || !id || !name) return []
        const keywords = [item.nameKr, item.nameEn, item.primaryMuscle && muscleLabel(item.primaryMuscle)].filter(Boolean).join(" ").toLowerCase()
        return [{ id, name, keywords, primaryMuscle: item.primaryMuscle ?? "", equipment: item.equipment ?? "" }]
    })
}

export function searchExercises(exercises: readonly Exercise[], query: string): Exercise[] {
    const words = query.trim().toLowerCase().split(/\s+/)
    return exercises.filter(({ keywords }) => words.every((word) => keywords.includes(word)))
}

/* ---------- the list ---------- */

const byName = (a: string, b: string) => a.localeCompare(b, "ko")

export const gymNamesOf = (items: readonly Equipment[]): string[] =>
    [...new Set(items.map((item) => item.gymName))].filter((name) => name !== "").sort(byName)

export interface ExerciseGroup {
    exerciseId: string
    items: Equipment[]
}

/** Grouped by exercise, because one piece of equipment is in use per exercise. The one in use comes first. */
export function groupByExercise(items: readonly Equipment[], nameOf: (exerciseId: string) => string): ExerciseGroup[] {
    const groups = new Map<string, Equipment[]>()
    for (const item of items) groups.set(item.exerciseId, [...(groups.get(item.exerciseId) ?? []), item])
    return [...groups]
        .map(([exerciseId, group]) => ({
            exerciseId,
            items: group.sort((a, b) => Number(b.selected) - Number(a.selected) || byName(a.gymName, b.gymName) || byName(a.alias, b.alias)),
        }))
        .sort((a, b) => byName(nameOf(a.exerciseId), nameOf(b.exerciseId)))
}

/** The server moves the selection within an exercise but answers with one row only. */
export function withSaved(items: readonly Equipment[], saved: Equipment): Equipment[] {
    const rest = items
        .filter((item) => item.id !== saved.id)
        .map((item) => (saved.selected && item.exerciseId === saved.exerciseId ? { ...item, selected: false } : item))
    return [...rest, saved]
}

/* ---------- writes ---------- */

/** The body of a write: the contract's fields and nothing else the object may carry. Left out, `unit` would become KG. */
export function toWrite({ gymName, alias, exerciseId, unit, unitKg, weightsKg, selected, sharedWithTrainer }: EquipmentWrite): EquipmentWrite {
    return { gymName, alias, exerciseId, ...(unit ? { unit } : {}), unitKg, weightsKg, ...(selected === undefined ? {} : { selected }), sharedWithTrainer }
}

/**
 * A PUT replaces the whole row. `current` has to be the row the server has now, or it could bring back sharing that was
 * turned off elsewhere. `selected` is left out: the server keeps it, and drops it when the exercise changes.
 */
export function toUpdate(current: Equipment, changes: Partial<EquipmentFields & Pick<Equipment, "sharedWithTrainer">>): EquipmentWrite {
    return toWrite({ ...current, ...changes, selected: undefined })
}

/**
 * A copy that belongs to whoever saves it. Only what describes the equipment is taken over: never the id, whether it is in
 * use, or that the original is shared.
 */
export const toOwnCopy = ({ gymName, alias, exerciseId, unit, unitKg, weightsKg }: Equipment): EquipmentWrite => ({
    gymName,
    alias,
    exerciseId,
    ...(unit ? { unit } : {}),
    unitKg,
    weightsKg: [...weightsKg],
    selected: false,
    sharedWithTrainer: false,
})

const plain = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase()

/**
 * The row an unanswered registration wrote, if it did: one that was not there before and has the same names. The weights
 * are not compared, because the server may round them and a missed match would invite a duplicate.
 */
export function findLostCreate(write: EquipmentWrite, knownIds: ReadonlySet<string>, items: readonly Equipment[]): Equipment | null {
    return (
        items.find(
            (item) =>
                !knownIds.has(item.id) &&
                item.exerciseId === write.exerciseId &&
                plain(item.gymName) === plain(write.gymName) &&
                plain(item.alias) === plain(write.alias),
        ) ?? null
    )
}
