/**
 * Meals that are not saved yet, kept on this device so that leaving the page does not lose them:
 * - "review": the text, the analysed or repeated foods and their date from /ai_quicklog;
 * - "form": what was typed into "식단 직접 기록".
 *
 * Both also keep `unanswered`, the exact rows of a save that got no answer. It is written before the request leaves,
 * because POST /api/diet-logs has no idempotency key: a page that comes back must ask about that save, not offer a
 * fresh one.
 *
 * Each entry carries its owner (JWT `uid`). Nothing is stored without a known owner, and nobody else's is ever read.
 */
import { accountStorage } from "@/lib/persona/storage"
import type { DietLogRequest } from "@/types/project"
import { DIET_DRAFT_KEYS, readAccountOwner } from "@/utils/accountScopedStorage"
import type { QuicklogDraftItem } from "@/utils/quicklogDraft"

export type DietDraftSlot = keyof typeof DIET_DRAFT_KEYS

/** Older than this, nobody remembers what the meal was. */
export const DIET_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface DietReviewDraft {
    text: string
    items: QuicklogDraftItem[] | null
    /** The AI server was away and the analysis is a simple one. */
    fallback: boolean
    logDate: string
}

export const DIET_FORM_FIELDS = ["foodName", "mealType", "loggedAt", "amountRaw", "amountG", "protein", "carbs", "fat", "kcal"] as const
export interface DietFormDraft {
    fields: Record<(typeof DIET_FORM_FIELDS)[number], string>
    logDate: string
}

type Kept<T> = T & { unanswered: DietLogRequest[] | null }
type Entry = Record<string, unknown>

const YMD = /^\d{4}-\d{2}-\d{2}$/
const SOURCES: readonly unknown[] = ["db", "db_estimate", "ai", "manual"]

const isRecord = (value: unknown): value is Entry => typeof value === "object" && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string => (typeof value === "string" ? value : "")
const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null)
const numberOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)

function storageOrNull(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
    if (typeof window === "undefined") return null
    try {
        return accountStorage()
    } catch {
        return null
    }
}

/** The stored entry of the signed-in account, or null. */
function readEntry(slot: DietDraftSlot): Entry | null {
    const storage = storageOrNull()
    const owner = readAccountOwner(storage)
    if (!storage || !owner) return null
    try {
        const entry: unknown = JSON.parse(storage.getItem(DIET_DRAFT_KEYS[slot]) ?? "null")
        if (!isRecord(entry) || entry.owner !== owner || typeof entry.savedAt !== "number") return null
        const age = Date.now() - entry.savedAt
        // A clock set back by a day is no reason to drop the meal.
        return age < DIET_DRAFT_MAX_AGE_MS ? entry : null
    } catch {
        return null
    }
}

function writeEntry(slot: DietDraftSlot, content: Entry): void {
    const storage = storageOrNull()
    const owner = readAccountOwner(storage)
    if (!storage || !owner) return
    try {
        storage.setItem(DIET_DRAFT_KEYS[slot], JSON.stringify({ ...content, owner, savedAt: Date.now() }))
    } catch {
        // Storage full or blocked: the page still holds everything.
    }
    for (const run of listeners) run()
}

export function clearDietDraft(slot: DietDraftSlot): void {
    try {
        storageOrNull()?.removeItem(DIET_DRAFT_KEYS[slot])
    } catch {
        // ignore
    }
    for (const run of listeners) run()
}

const listeners = new Set<() => void>()

/** A save that was still running when its page closed settles the draft later. Whoever shows the draft hears of it here. */
export function onDietDraftChange(run: () => void): () => void {
    listeners.add(run)
    return () => void listeners.delete(run)
}

/** Rows are sent again exactly as they were, so one unreadable row makes the whole save unreadable. */
function unansweredOf(entry: Entry | null): DietLogRequest[] | null {
    const rows = entry?.unanswered
    if (!Array.isArray(rows) || rows.length === 0) return null
    const readable = rows.every((row) => isRecord(row) && textOf(row.foodName).trim() !== "" && YMD.test(textOf(row.logDate)) && SOURCES.includes(row.source))
    return readable ? (rows as DietLogRequest[]) : null
}

/** `rows`: about to be sent. Null: the server gave an answer, or the user settled it. */
export function keepUnanswered(slot: DietDraftSlot, rows: readonly DietLogRequest[] | null): void {
    const entry = readEntry(slot)
    if (rows === null && !entry) return
    writeEntry(slot, { ...entry, unanswered: rows })
}

function itemOf(value: unknown): QuicklogDraftItem | null {
    if (!isRecord(value) || textOf(value.key) === "" || textOf(value.foodName).trim() === "" || !SOURCES.includes(value.source)) return null
    const recorded = value.recordedAmount
    return {
        key: textOf(value.key),
        foodName: textOf(value.foodName),
        amount: numberOrNull(value.amount),
        unit: textOrNull(value.unit),
        proteinG: numberOrNull(value.proteinG),
        carbsG: numberOrNull(value.carbsG),
        fatG: numberOrNull(value.fatG),
        kcal: numberOrNull(value.kcal),
        source: value.source as QuicklogDraftItem["source"],
        ...(typeof value.estimateNote === "string" ? { estimateNote: value.estimateNote } : {}),
        mealType: textOrNull(value.mealType),
        loggedAt: textOrNull(value.loggedAt),
        ...(isRecord(recorded) ? { recordedAmount: { amountG: numberOrNull(recorded.amountG), amountRaw: textOrNull(recorded.amountRaw) } } : {}),
    }
}

export function readReviewDraft(): Kept<DietReviewDraft> | null {
    const entry = readEntry("review")
    if (!entry) return null
    const items = Array.isArray(entry.items) ? entry.items.map(itemOf).filter((item) => item !== null) : []
    const unanswered = unansweredOf(entry)
    const text = textOf(entry.text)
    if (items.length === 0 && !unanswered && text.trim() === "") return null
    const logDate = textOf(entry.logDate)
    return {
        text,
        items: items.length > 0 ? items : null,
        fallback: entry.fallback === true,
        // Rows without a date of their own must not land on today by accident; the page then asks for one.
        logDate: YMD.test(logDate) ? logDate : "",
        unanswered,
    }
}

export function writeReviewDraft(draft: DietReviewDraft): void {
    const unanswered = unansweredOf(readEntry("review"))
    if (!draft.items?.length && draft.text.trim() === "" && !unanswered) clearDietDraft("review")
    else writeEntry("review", { ...draft, unanswered })
}

export function readFormDraft(): Kept<DietFormDraft> | null {
    const entry = readEntry("form")
    if (!entry) return null
    const stored = isRecord(entry.fields) ? entry.fields : {}
    const fields = Object.fromEntries(DIET_FORM_FIELDS.map((name) => [name, textOf(stored[name])])) as DietFormDraft["fields"]
    const unanswered = unansweredOf(entry)
    const logDate = textOf(entry.logDate)
    if ((!isFormTyped(fields) || !YMD.test(logDate)) && !unanswered) return null
    return { fields, logDate, unanswered }
}

/** The meal and the time are filled in by default or by one tap, so they alone are nothing to keep. */
export const isFormTyped = ({ foodName, amountRaw, amountG, protein, carbs, fat, kcal }: DietFormDraft["fields"]): boolean =>
    [foodName, amountRaw, amountG, protein, carbs, fat, kcal].some((value) => value.trim() !== "")

export function writeFormDraft(draft: DietFormDraft): void {
    writeEntry("form", { ...draft, unanswered: unansweredOf(readEntry("form")) })
}
