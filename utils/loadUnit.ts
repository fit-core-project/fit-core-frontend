/**
 * What a kg number of the weight API counts. The three are different things, not different scales, so a number is never
 * turned from one into another: it is shown as it came, with the word for what it counts.
 */
import type { LoadUnit } from "@/types/routine"

export const LOAD_UNITS: readonly LoadUnit[] = ["KG", "ASSIST_KG", "PER_HAND_KG"]

export const LOAD_UNIT_LABEL: Record<LoadUnit, string> = {
    KG: "일반 중량",
    ASSIST_KG: "보조 중량",
    PER_HAND_KG: "한 손 기준",
}

export const isLoadUnit = (value: unknown): value is LoadUnit => LOAD_UNITS.some((unit) => unit === value)

/** "보조 중량 20kg". A plain load, also one without a unit, needs no word. */
export const withLoadUnit = (load: string, unit: LoadUnit | undefined): string =>
    unit === undefined || unit === "KG" ? load : `${LOAD_UNIT_LABEL[unit]} ${load}`
