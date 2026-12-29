/**
 * Guards for the answers that have none in the app: sharing, consent and the member's own records. Like the PT guards
 * they copy only the agreed fields and throw on anything else, and an error names the field, never the value.
 */
import type { ConsentNotice, ConsentPurpose, ConsentState } from "@/app/privacy/trainer/privacyApi"
import { ContractError, utcInstant } from "@/app/trainer/contract"
import type {
    MemberShare,
    ReceivedShare,
    ReceivedShareDetail,
    ShareConsent,
    ShareContent,
    ShareFood,
    ShareItemType,
    SharePreview,
    ShareSet,
} from "@/app/trainer/shares/sharesApi"
import { dayText } from "@/app/trainer/shares/shareText"
import { mealLabel } from "@/utils/displayLabels"

type Fields = Record<string, unknown>

function record(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Fields
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new ContractError(field)
    return value
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(field)
    return value
}

function flag(value: unknown, field: string): boolean {
    if (typeof value !== "boolean") throw new ContractError(field)
    return value
}

function amount(value: unknown, field: string): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ContractError(field)
    return value
}

function count(value: unknown, field: string, min = 0): number {
    if (!Number.isSafeInteger(value) || (value as number) < min) throw new ContractError(field)
    return value as number
}

function matching(value: unknown, pattern: RegExp, field: string): string {
    const raw = text(value, field)
    if (!pattern.test(raw)) throw new ContractError(field)
    return raw
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    const match = allowed.find((item) => item === value)
    if (match === undefined) throw new ContractError(field)
    return match
}

/** An answer about anything but what was asked for must not be shown. */
function same(value: unknown, expected: string, field: string): string {
    if (value !== expected) throw new ContractError(field)
    return expected
}

const optional = <T>(value: unknown, field: string, read: (value: unknown, field: string) => T): T | null =>
    value === null || value === undefined ? null : read(value, field)

const day = (value: unknown, field: string): string => matching(value, /^\d{4}-\d{2}-\d{2}$/, field)

/** A name the screen can do without. */
const label = (value: unknown): string | null => (typeof value === "string" && value.trim()) || null

/** The weight screen reads its answers with the same guards. */
export { amount, count, day, flag, label, list, oneOf, optional, record, same, text }

/* Sharing */

const ITEM_TYPES: readonly ShareItemType[] = ["ROUTINE", "WORKOUT", "DIET"]

function parseSet(value: unknown): ShareSet {
    const d = record(value, "sets[]")
    return {
        setIndex: count(d.setIndex, "setIndex", 1),
        setType: text(d.setType, "setType"),
        reps: count(d.reps, "reps"),
        weightKg: optional(d.weightKg, "weightKg", amount),
        restSec: optional(d.restSec, "restSec", count),
    }
}

function parseFood(value: unknown): ShareFood {
    const d = record(value, "food")
    return {
        mealType: optional(d.mealType, "mealType", text),
        name: text(d.name, "name"),
        amountG: optional(d.amountG, "amountG", amount),
        kcal: amount(d.kcal, "kcal"),
        proteinG: optional(d.proteinG, "proteinG", amount),
        carbsG: optional(d.carbsG, "carbsG", amount),
        fatG: optional(d.fatG, "fatG", amount),
    }
}

/** Without its food or exercises a member would approve, and a trainer would read, an empty record. */
function parseContent(value: unknown, itemType: ShareItemType): ShareContent {
    const d = record(value, "content")
    const diet = itemType === "DIET"
    return {
        date: optional(d.date, "date", day),
        minutes: optional(d.minutes, "minutes", count),
        exercises: diet
            ? null
            : list(d.exercises, "exercises").map((item) => {
                  const exercise = record(item, "exercises[]")
                  return { name: text(exercise.name, "name"), sets: list(exercise.sets, "sets").map(parseSet) }
              }),
        food: diet ? parseFood(d.food) : null,
    }
}

const period = (d: Fields) => ({
    approvedAt: utcInstant(d.approvedAt, "approvedAt"),
    expiresAt: utcInstant(d.expiresAt, "expiresAt"),
})

export function parseShareConsent(data: unknown, linkId: string): ShareConsent {
    const d = record(data, "consent")
    return {
        linkId: same(d.linkId, linkId, "linkId"),
        granted: flag(d.granted, "granted"),
        grantedAt: optional(d.grantedAt, "grantedAt", utcInstant),
        sensitiveAllowed: flag(d.sensitiveAllowed, "sensitiveAllowed"),
        noticeVersion: text(d.noticeVersion, "noticeVersion"),
        notice: list(d.notice, "notice").map((item) => {
            const line = record(item, "notice[]")
            return { title: text(line.title, "title"), text: text(line.text, "text") }
        }),
    }
}

export interface RecordRef {
    itemType: ShareItemType
    itemId: string
}

export function parseSharePreview(data: unknown, linkId: string, asked: RecordRef): SharePreview {
    const d = record(data, "preview")
    same(d.itemType, asked.itemType, "itemType")
    return {
        linkId: same(d.linkId, linkId, "linkId"),
        itemType: asked.itemType,
        itemId: same(d.itemId, asked.itemId, "itemId"),
        previewHash: matching(d.previewHash, /^[0-9a-f]{64}$/, "previewHash"),
        noticeVersion: text(d.noticeVersion, "noticeVersion"),
        shareDays: count(d.shareDays, "shareDays", 1),
        content: parseContent(d.content, asked.itemType),
    }
}

export function parseMemberShare(data: unknown): MemberShare {
    const d = record(data, "share")
    const itemType = oneOf(d.itemType, ITEM_TYPES, "itemType")
    return {
        shareId: text(d.shareId, "shareId"),
        itemType,
        itemId: text(d.itemId, "itemId"),
        ...period(d),
        content: parseContent(d.content, itemType),
    }
}

export const parseMemberShares = (data: unknown): MemberShare[] => list(data, "shares").map(parseMemberShare)

export function parseApprovedShare(data: unknown, asked: RecordRef): MemberShare {
    const share = parseMemberShare(data)
    same(share.itemType, asked.itemType, "itemType")
    same(share.itemId, asked.itemId, "itemId")
    return share
}

export function parseReceivedShares(data: unknown): ReceivedShare[] {
    return list(data, "received").map((item) => {
        const d = record(item, "received[]")
        return {
            shareId: text(d.shareId, "shareId"),
            itemType: oneOf(d.itemType, ITEM_TYPES, "itemType"),
            date: optional(d.date, "date", day),
            ...period(d),
        }
    })
}

export function parseReceivedShare(data: unknown, shareId: string): ReceivedShareDetail {
    const d = record(data, "received")
    const itemType = oneOf(d.itemType, ITEM_TYPES, "itemType")
    return {
        shareId: same(d.shareId, shareId, "shareId"),
        itemType,
        ...period(d),
        content: parseContent(d.content, itemType),
    }
}

/* Privacy consent */

const PURPOSES: readonly ConsentPurpose[] = ["SERVICE", "SENSITIVE", "QUALITY"]

function parseNotice(value: unknown): ConsentNotice {
    const d = record(value, "notice")
    return {
        title: text(d.title, "title"),
        purpose: text(d.purpose, "purpose"),
        items: text(d.items, "items"),
        recipient: text(d.recipient, "recipient"),
        retention: text(d.retention, "retention"),
        refusal: text(d.refusal, "refusal"),
        withdrawal: text(d.withdrawal, "withdrawal"),
    }
}

export function parseConsents(data: unknown): ConsentState[] {
    return list(record(data, "consents").consents, "consents").map((item) => {
        const d = record(item, "consents[]")
        return {
            purpose: oneOf(d.purpose, PURPOSES, "purpose"),
            granted: flag(d.granted, "granted"),
            available: flag(d.available, "available"),
            reconsentRequired: flag(d.reconsentRequired, "reconsentRequired"),
            version: text(d.version, "version"),
            grantedAt: optional(d.grantedAt, "grantedAt", utcInstant),
            withdrawnAt: optional(d.withdrawnAt, "withdrawnAt", utcInstant),
            notice: parseNotice(d.notice),
        }
    })
}

/* The member's own records. These titles are for the member only and are never sent. */

export interface OwnRecord {
    id: string
    date: string
    title: string
    meta: string
}

export interface RecordPage {
    records: OwnRecord[]
    last: boolean
}

/** "스쿼트 외 1개", or null when the answer has no names. */
function exerciseNames(sets: unknown[]): string | null {
    const names = new Set<string>()
    for (const set of sets) {
        const name = label((set as Fields | null)?.exerciseNameSnapshot)
        if (name !== null) names.add(name)
    }
    const [first] = names
    if (first === undefined) return null
    return names.size === 1 ? first : `${first} 외 ${names.size - 1}개`
}

export function parseWorkouts(data: unknown): RecordPage {
    const d = record(data, "workouts")
    return {
        last: flag(d.last, "last"),
        records: list(d.content, "content").map((item) => {
            const workout = record(item, "content[]")
            const date = day(workout.workoutDate, "workoutDate")
            const sets = list(workout.sets, "sets")
            return {
                id: text(workout.id, "id"),
                date,
                title: dayText(date) ?? "운동 기록",
                meta: [exerciseNames(sets), `${sets.length}세트`].filter(Boolean).join(" · "),
            }
        }),
    }
}

export function parseDiet(data: unknown, date: string): RecordPage {
    const d = record(data, "diet")
    same(d.date, date, "date")
    return {
        last: true,
        records: list(d.items, "items").map((item) => {
            const food = record(item, "items[]")
            const meal = mealLabel(typeof food.mealType === "string" ? food.mealType : null)
            const kcal = optional(food.kcal, "kcal", amount)
            return {
                id: text(food.id, "id"),
                date,
                title: text(food.foodName, "foodName"),
                meta: kcal === null ? meal : `${meal} · ${kcal}kcal`,
            }
        }),
    }
}

/** One of the member's own meals with everything the server stored. A 0 is a value and stays apart from a missing one. */
export interface SavedMeal {
    id: string
    foodName: string
    mealType: string | null
    amountG: number | null
    amountRaw: string | null
    kcal: number | null
    proteinG: number | null
    carbsG: number | null
    fatG: number | null
}

export function parseMeals(data: unknown, date: string): SavedMeal[] {
    const d = record(data, "diet")
    same(d.date, date, "date")
    return list(d.items, "items").map((item) => {
        const food = record(item, "items[]")
        return {
            id: text(food.id, "id"),
            foodName: text(food.foodName, "foodName"),
            mealType: label(food.mealType),
            amountG: optional(food.amountG, "amountG", amount),
            amountRaw: label(food.amountRaw),
            kcal: optional(food.kcal, "kcal", amount),
            proteinG: optional(food.proteinG, "proteinG", amount),
            carbsG: optional(food.carbsG, "carbsG", amount),
            fatG: optional(food.fatG, "fatG", amount),
        }
    })
}

/* Creating a record */

export interface CatalogExercise {
    id: string
    name: string
    nameEn: string | null
}

/** The server names a shared exercise by this id and in this order: the Korean name, or else the English one. */
export function parseCatalog(data: unknown): CatalogExercise[] {
    return list(data, "catalog").flatMap((item) => {
        const d = record(item, "catalog[]")
        const id = typeof d.id === "number" ? String(count(d.id, "id", 1)) : matching(d.id, /^[1-9]\d{0,17}$/, "id")
        const nameEn = label(d.nameEn)
        const name = label(d.nameKr) ?? nameEn
        return name === null ? [] : [{ id, name, nameEn: nameEn === name ? null : nameEn }]
    })
}

/* Only the id proves that it was stored. More conditions would report a stored record as an uncertain one. */

export const parseCreatedWorkout = (data: unknown): string => text(record(data, "workout").id, "id")

/** One id for every meal that was sent. */
export function parseCreatedMeals(data: unknown, sent: number): string[] {
    const items = list(data, "meals")
    if (items.length !== sent) throw new ContractError("meals")
    return items.map((item) => text(record(item, "meals[]").id, "id"))
}

export const parseCreatedMeal = (data: unknown): string => parseCreatedMeals(data, 1)[0]
