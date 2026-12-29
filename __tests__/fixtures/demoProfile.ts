/** Test-only member profile. Never import this from app, lib, services or utils. */
import type { UserResponse, UserUpdateRequest } from "@/types/project"
import { editableProfileFields } from "@/utils/profileUpdate"

const DAY_MS = 86_400_000
const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** A filled-in ordinary member with body-composition history relative to `today` (YYYY-MM-DD), newest first. */
export function buildDemoProfile(today = "2026-11-17"): UserResponse {
    return {
        userId: "member-001",
        email: "member@example.invalid",
        name: "Test Member",
        nickname: "테스트 회원",
        profileImageUrl: null,
        gender: "MALE",
        birthDate: "1994-05-21",
        status: "ACTIVE",
        roles: ["ROLE_USER"],
        linkedProviders: ["kakao"],
        notes: "",
        goalType: "hypertrophy",
        splitType: "pushPullLegs",
        experienceLevel: "advanced",
        trainingDaysPerWeek: 4,
        splitLabel: "Push / Pull / Legs",
        bodyWeightKg: 82.5,
        bodyFatPct: 14.9,
        availableDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"],
        equipmentAccess: ["BARBELL", "DUMBBELL", "MACHINE", "CABLE", "BODYWEIGHT"],
        unpreferredExerciseIds: [],
        preferredExerciseIds: ["ex_1", "ex_2"],
        painAreas: [
            { area: "front-deltoids", note: "오버헤드 프레스 고중량 시 불편감" },
            { area: "lower-back", note: "데드리프트 후 피로 누적" },
        ],
        strengthBaseline: [{ exerciseId: "30", exerciseNameSnapshot: "Barbell Bench Press", workingWeightKg: 97.5, reps: 6 }],
        bodyCompositionSnapshot: [
            { measuredAt: addDays(today, -2), source: "manual", bodyWeightKg: 82.5, skeletalMuscleMassKg: 38.6, bodyFatPct: 14.9 },
            { measuredAt: addDays(today, -12), source: "manual", bodyWeightKg: 82.9, skeletalMuscleMassKg: 38.3, bodyFatPct: 15.3 },
        ],
        profileVersion: 1,
        createdAt: `${addDays(today, -49)}T00:00:00Z`,
        updatedAt: `${addDays(today, -2)}T00:00:00Z`,
    }
}

export const demoProfile: UserResponse = buildDemoProfile()

/** Mirrors the backend merge: keys that are undefined or null keep the stored value; [] clears a list. */
export function mergeProfileUpdate(current: UserResponse, request: UserUpdateRequest): UserResponse {
    const defined = Object.fromEntries(
        Object.entries(editableProfileFields(request)).filter(([, value]) => value !== undefined && value !== null)
    ) as Partial<UserResponse>
    return { ...current, ...defined }
}
