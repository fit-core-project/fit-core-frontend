import type { UserUpdateRequest } from "@/types/project"

// Profile forms may receive a full account object. Never forward account state or consent
// through this endpoint, including when a caller passes additional keys at runtime.
const editable = {
    nickname: true,
    gender: true,
    birthDate: true,
    goalType: true,
    splitType: true,
    experienceLevel: true,
    trainingDaysPerWeek: true,
    splitLabel: true,
    bodyWeightKg: true,
    bodyFatPct: true,
    availableDays: true,
    equipmentAccess: true,
    unpreferredExerciseIds: true,
    preferredExerciseIds: true,
    painAreas: true,
    strengthBaseline: true,
    bodyCompositionSnapshot: true,
} satisfies Record<keyof UserUpdateRequest, true>

export function editableProfileFields(request: UserUpdateRequest): UserUpdateRequest {
    return Object.fromEntries(Object.entries(request).filter(([key]) => Object.hasOwn(editable, key)))
}
