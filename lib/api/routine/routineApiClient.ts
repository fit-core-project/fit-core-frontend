import AxiosController from "@/lib/axios/AxiosController"
import { accountStorage } from "@/lib/persona/storage"
import { RoutineDraft, RoutineBlock, RoutineFinalResponse } from "@/types/routine"
import { RoutineGenerateRequest } from "@/utils/requestAssembler"
import { guardGenerateResponse, guardFinalizeResponse } from "@/utils/responseGuard"
import { Page } from "@/types/project"

// Golden 계약 기준: finalRoutinePayload는 전체 draft가 아닌 routineBlocks 중심 clean payload
export interface FinalizeCleanPayload {
    routineBlocks: RoutineBlock[]
}

export interface FinalizePayload {
    targetWorkoutDate: string
    finalRoutinePayload: FinalizeCleanPayload
    acceptedWithoutEdits: boolean
    userEditSummary: string[]
}

/** Fills in what the backend leaves out of a manual draft. */
function normalizeManualDraft(data: RoutineDraft, title?: string): RoutineDraft {
    return {
        ...data,
        routineBlocks: data.routineBlocks ?? [],
        rationaleSummary: data.rationaleSummary ?? [],
        warnings: data.warnings ?? [],
        totalEstimatedTime: data.totalEstimatedTime ?? 0,
        summaryTitle: data.summaryTitle || title || "새 루틴",
        isFallback: data.isFallback ?? false,
    }
}

/** What the user can edit, in order. Texts and candidates are left out: they do not change the workout. */
const routineShape = (blocks: RoutineBlock[]): string =>
    JSON.stringify(
        blocks.map((block) => [
            block.exerciseId,
            block.prescription.map((set) => [set.targetReps, Math.round((set.targetWeightKg ?? 0) * 100), set.targetRestSec]),
        ])
    )

const isSameRoutine = (saved: RoutineBlock[] | undefined, sent: RoutineBlock[]): boolean =>
    Array.isArray(saved) && saved.every((block) => Array.isArray(block.prescription)) && routineShape(saved) === routineShape(sent)

const routineApiClient = {
    generate: async (request: RoutineGenerateRequest): Promise<RoutineDraft> => {
        const data = await AxiosController.post<unknown>("/api/routines/generate", request)
        guardGenerateResponse(data)
        return data
    },

    finalize: async (draftId: string, payload: FinalizePayload): Promise<string> => {
        const result = await AxiosController.post<{ routineFinalId: string; targetSplitLabel?: string }>(
            `/api/routines/drafts/${draftId}/finalize`,
            payload
        )
        const finalId = result.routineFinalId ?? null
        guardFinalizeResponse(finalId)
        if (result.targetSplitLabel) {
            accountStorage().setItem("fitcore_split_label", result.targetSplitLabel)
        }
        return finalId
    },

    /**
     * The id of the routine an unanswered `finalize` saved, or null when it is not in the newest saved routines.
     * Only the same draft with the same sets counts: one draft can be edited and saved again on purpose.
     */
    findFinalized: async (draftId: string, payload: FinalizePayload): Promise<string | null> => {
        const page = await routineApiClient.getMyFinals(0, 20)
        if (!Array.isArray(page?.content)) throw new Error("[Runtime Guard] saved routines answer has no content")
        const saved = page.content.find(
            (item) =>
                item.routineDraftId === draftId &&
                isSameRoutine(item.finalRoutinePayload?.routineBlocks, payload.finalRoutinePayload.routineBlocks)
        )
        if (!saved) return null
        guardFinalizeResponse(saved.routineFinalId)
        if (saved.targetSplitLabel) accountStorage().setItem("fitcore_split_label", saved.targetSplitLabel)
        return saved.routineFinalId
    },

    getMyFinals: async (page = 0, size = 20): Promise<Page<RoutineFinalResponse>> => {
        return AxiosController.get<Page<RoutineFinalResponse>>(
            `/api/routines/finals?page=${page}&size=${size}`
        )
    },

    getFinal: async (routineFinalId: string): Promise<RoutineFinalResponse> => {
        return AxiosController.get<RoutineFinalResponse>(`/api/routines/finals/${routineFinalId}`)
    },

    createManualDraft: async (title?: string): Promise<RoutineDraft> => {
        const data = await AxiosController.post<RoutineDraft>(
            "/api/routines/drafts/manual",
            title ? { title } : {}
        )
        return normalizeManualDraft(data, title)
    },
}

export default routineApiClient
