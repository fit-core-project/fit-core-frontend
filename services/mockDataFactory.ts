/** Types only. The mock builders are gone: every screen reads the backend. The path is kept for its importers. */
import { GoalType, SplitType } from "@/types/enums"

export interface UserPainProfile {
    readonly painAreas: readonly string[]
}

export interface UserCondition extends UserPainProfile {
    doms: Partial<Record<string, 1 | 2>>
    painAreas: string[]
}

export interface UserPreferences {
    timeAvailable: number
    goal: GoalType
    equipment: string[]
    weeklyFrequency: number
    splitPreference: SplitType
    strengthBaseline: Record<string, number>
}

export interface ExerciseCatalogItem {
    id: string
    nameKr: string
    nameEn: string
    primaryMuscle: string
    secondaryMuscles: string[]
    equipment: string
    tier: 1 | 2 | 3
}

export interface RecentRecord {
    exerciseId: string
    defaultWeight: number
    defaultReps: number
}
