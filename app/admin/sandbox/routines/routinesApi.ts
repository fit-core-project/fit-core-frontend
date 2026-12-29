/**
 * The routine endpoints as one persona. Everything goes through `session.call`. The app's own routine client is not used on
 * purpose: it sends as the real account and writes to the real account's storage.
 */
import type { MemberBudget } from "@/app/ai-budget/contract"
import { ContractError } from "@/app/trainer/contract"
import type { FinalizePayload } from "@/lib/api/routine/routineApiClient"
import { requireAllowance } from "@/lib/axios/paidAccess"
import type { RoutineBlock, RoutineDraft, SetPrescription } from "@/types/routine"
import { withCheckedRecommendations, withoutRecommendations } from "@/utils/weightRecommendation"
import { getKstToday } from "@/utils/date"
import { splitLabel, splitTitle } from "@/utils/displayLabels"
import type { RoutineGenerateRequest } from "@/utils/requestAssembler"
import { guardGenerateResponse } from "@/utils/responseGuard"
import { normalizeRoutineResponse } from "@/utils/routineAdapter"
import { parsePersonaBudget, PATHS } from "../_lib/sandboxContract"
import type { PersonaSession } from "../_lib/sandboxSession"
import { isRoutineId, ROUTINE_PATHS } from "./allow"

export type Session = Pick<PersonaSession, "id" | "call"> & Partial<Pick<PersonaSession, "persona">>

export interface SavedRoutine {
    finalId: string
    /** The draft it was saved from. It is how a save whose answer was lost is found again. */
    draftId: string | null
    title: string
    /** yyyy-MM-dd */
    workoutDate: string | null
    /** Null when the server left it out, as the finalize example does. */
    minutes: number | null
    fallback: boolean
    warnings: string[]
    blocks: RoutineBlock[]
}

export interface SavedRoutines {
    items: SavedRoutine[]
    hasMore: boolean
}

type Fields = Record<string, unknown>

/* Error messages name the field, never the value: a note or a pain area may come back in an answer. */

function record(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(`routines ${field}`)
    return value as Fields
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new ContractError(`routines ${field}`)
    return value
}

function amount(value: unknown, field: string): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ContractError(`routines ${field}`)
    return value
}

function id(value: unknown, field: string): string {
    if (!isRoutineId(value)) throw new ContractError(`routines ${field}`)
    return value
}

/** Checks what the screen shows and keeps every other field, because saving sends the blocks back. A weight may be left out. */
function parseBlocks(value: unknown): RoutineBlock[] {
    return list(value, "routineBlocks").map((item) => {
        const block = record(item, "routineBlocks[]")
        if (typeof block.exerciseName !== "string" || block.exerciseName.trim() === "") throw new ContractError("routines exerciseName")
        return {
            ...(block as unknown as RoutineBlock),
            prescription: list(block.prescription, "prescription").map((entry) => {
                const set = record(entry, "prescription[]")
                return {
                    ...(set as unknown as SetPrescription),
                    targetReps: amount(set.targetReps, "targetReps"),
                    targetRestSec: amount(set.targetRestSec, "targetRestSec"),
                    targetWeightKg: set.targetWeightKg == null ? null : amount(set.targetWeightKg, "targetWeightKg"),
                }
            }),
        }
    })
}

export function parseDraft(data: unknown): RoutineDraft {
    guardGenerateResponse(data)
    const draft = normalizeRoutineResponse(data)
    const checked = withCheckedRecommendations({
        ...draft,
        routineDraftId: id(draft.routineDraftId, "routineDraftId"),
        isFallback: draft.isFallback || draft.generationStatus === "fallback",
        rationaleSummary: draft.rationaleSummary.filter((line) => line.trim() !== ""),
        routineBlocks: parseBlocks(draft.routineBlocks),
    })
    return { ...checked, routineBlocks: withoutRecommendations(checked.routineBlocks) }
}

export function parseSaved(data: unknown): SavedRoutine {
    const d = record(data, "final")
    const payload = record(d.finalRoutinePayload, "finalRoutinePayload")
    const split = typeof d.targetSplitLabel === "string" ? d.targetSplitLabel : null
    const title = typeof payload.summaryTitle === "string" ? payload.summaryTitle.trim() : ""
    const minutes = payload.totalEstimatedTime
    return {
        finalId: id(d.routineFinalId, "routineFinalId"),
        draftId: isRoutineId(d.routineDraftId) ? d.routineDraftId : null,
        title: title || splitTitle(split) || splitLabel(split),
        workoutDate: typeof d.targetWorkoutDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.targetWorkoutDate) ? d.targetWorkoutDate : null,
        minutes: typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0 ? minutes : null,
        fallback: payload.fallback === true,
        warnings: Array.isArray(payload.warnings) ? payload.warnings.filter((line) => typeof line === "string") : [],
        blocks: parseBlocks(payload.routineBlocks),
    }
}

function parsePage(data: unknown): SavedRoutines {
    const d = record(data, "finals")
    return { items: list(d.content, "content").map(parseSaved), hasMore: d.last === false }
}

export const loadBudget = (session: Session): Promise<MemberBudget> => session.call("GET", PATHS.budget, (value) => parsePersonaBudget(value, session.persona))

/** Reads the first `pages` pages again each time, so nothing on screen is older than the last answer. */
export async function loadSaved(session: Session, pages: number): Promise<SavedRoutines> {
    const found = new Map<string, SavedRoutine>()
    let hasMore = true
    for (let page = 0; page < pages && hasMore; page++) {
        const answer = await session.call("GET", ROUTINE_PATHS.finals(page), parsePage)
        for (const item of answer.items) found.set(item.finalId, item)
        hasMore = answer.hasMore
    }
    return { items: [...found.values()], hasMore }
}

/** An answer about another routine must never be shown as this one. */
export const loadSavedOne = (session: Session, finalId: string): Promise<SavedRoutine> =>
    session.call("GET", ROUTINE_PATHS.final(finalId), (data) => {
        const saved = parseSaved(data)
        if (saved.finalId !== finalId) throw new ContractError("routines routineFinalId")
        return saved
    })

/**
 * Call only from a button press: it reaches the real AI and costs real money. The persona's own allowance is asked for right
 * before, and a refusal there means nothing was sent. `onSend` marks the point after which the request may have been counted.
 */
export async function generateDraft(
    session: Session,
    request: RoutineGenerateRequest,
    signal: AbortSignal,
    onSend: () => void,
): Promise<RoutineDraft> {
    requireAllowance(ROUTINE_PATHS.generate, await session.call("GET", PATHS.budget, (data) => data, { signal }), (value) => parsePersonaBudget(value, session.persona))
    signal.throwIfAborted()
    onSend()
    const draft = await session.call("POST", ROUTINE_PATHS.generate, parseDraft, { body: request, signal, ai: true })
    signal.throwIfAborted()
    return draft
}

/** Saves the draft as it came. Resolves to the id of the saved routine; its content is always read from the server. */
export function saveDraft(session: Session, draft: RoutineDraft): Promise<string> {
    const body: FinalizePayload = {
        targetWorkoutDate: getKstToday(),
        finalRoutinePayload: { routineBlocks: draft.routineBlocks },
        acceptedWithoutEdits: true,
        userEditSummary: [],
    }
    return session.call(
        "POST",
        ROUTINE_PATHS.finalize(draft.routineDraftId),
        (data) => {
            const d = record(data, "finalize")
            if (d.routineDraftId != null && d.routineDraftId !== draft.routineDraftId) throw new ContractError("routines routineDraftId")
            return id(d.routineFinalId, "routineFinalId")
        },
        { body },
    )
}
