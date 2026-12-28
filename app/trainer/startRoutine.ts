import routineApiClient from "@/lib/api/routine/routineApiClient"
import type { RoutineFinalResponse } from "@/types/routine"
import { needsOverwriteConfirm, writeActiveRoutine } from "@/utils/activeWorkout"
import { clearProgramContext } from "@/utils/programContext"
import { finalRoutineToDraft, prepareFinalRoutineForPlay } from "@/utils/routinePlay"
import { assertAccount, runForAccount } from "./session"

export const EDIT_PATH = "/routine/draft?mode=manual"

export type StartKind = "play" | "edit"
export type StartResult = { status: "needsConfirm" } | { status: "abandoned" } | { status: "ready"; path: string }

/**
 * Opens the member's own copy in the existing player or draft editor. Both replace the active routine, so
 * an unfinished workout is replaced only when `confirmed` (the member chose it on the confirmation sheet)
 * and only while `isCurrent()` says the member is still on the screen that asked.
 *
 * Editing opens a new manual draft holding the copy's exercises. The copy's own draft is already finalized,
 * and finalizing it again may return the stored routine without the edits. The received copy stays as it is.
 */
export async function startOwnedRoutine(
    accountId: string,
    kind: StartKind,
    routine: RoutineFinalResponse,
    { confirmed, isCurrent }: { confirmed: boolean; isCurrent: () => boolean },
): Promise<StartResult> {
    const blocked = () => !confirmed && needsOverwriteConfirm()
    if (blocked()) return { status: "needsConfirm" }

    if (kind === "play") {
        assertAccount(accountId)
        return { status: "ready", path: prepareFinalRoutineForPlay(routine, { confirmOverwrite: () => true }) }
    }

    const copy = finalRoutineToDraft(routine)
    const draft = await runForAccount(accountId, () => routineApiClient.createManualDraft(copy.summaryTitle))
    if (!isCurrent()) return { status: "abandoned" }
    // Another tab may have started a workout while the draft was being created.
    if (blocked()) return { status: "needsConfirm" }
    clearProgramContext()
    writeActiveRoutine(
        { ...draft, summaryTitle: copy.summaryTitle, totalEstimatedTime: copy.totalEstimatedTime, routineBlocks: copy.routineBlocks },
        { finalId: null },
    )
    return { status: "ready", path: EDIT_PATH }
}
