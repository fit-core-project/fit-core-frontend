import type { AcceptedInvite, InvitePreview } from "./contract"
import { type TrainerErrorKind, trainerErrorMessage } from "./errors"

/**
 * The member's invite steps. The code lives in this state only and leaves it as soon as it is not needed:
 * after saving, after a code the server refuses, and when the member starts over.
 */
export type MemberFlow =
    | { step: "enter"; message: string | null }
    | { step: "preview"; code: string; preview: InvitePreview; message: string | null }
    | { step: "saved"; accepted: AcceptedInvite }
    /** The server answered the acceptance, but the copy could not be read. It may well be saved. */
    | { step: "unverified" }

export type MemberFlowEvent =
    | { type: "previewed"; code: string; preview: InvitePreview }
    | { type: "previewFailed"; kind: TrainerErrorKind }
    | { type: "accepted"; accepted: AcceptedInvite }
    | { type: "acceptFailed"; kind: TrainerErrorKind }
    | { type: "reset" }

export const INITIAL_MEMBER_FLOW: MemberFlow = { step: "enter", message: null }

export function memberFlowReducer(state: MemberFlow, event: MemberFlowEvent): MemberFlow {
    switch (event.type) {
        case "previewed":
            return { step: "preview", code: event.code, preview: event.preview, message: null }
        case "previewFailed":
            return { step: "enter", message: trainerErrorMessage("preview", event.kind) }
        case "accepted":
            return { step: "saved", accepted: event.accepted }
        case "acceptFailed":
            if (state.step !== "preview") return state
            if (event.kind === "malformed") return { step: "unverified" }
            // The code stopped working between preview and confirmation: nothing left to confirm.
            if (event.kind === "notFound" || event.kind === "badRequest") {
                return { step: "enter", message: trainerErrorMessage("accept", event.kind) }
            }
            // Keep the preview: repeating the same acceptance does not create a second copy (contract).
            return { ...state, message: trainerErrorMessage("accept", event.kind) }
        case "reset":
            return INITIAL_MEMBER_FLOW
    }
}
