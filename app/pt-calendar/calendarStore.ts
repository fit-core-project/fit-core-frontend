/**
 * State of one link's calendar, kept outside React so that the order of answers can be reasoned about and tested.
 *
 * - Only the newest read counts. A read started before a write is dropped, because it may show the old state.
 * - A write carries the version the user saw. If a read shows that it changed, the confirmation closes instead of
 *   quietly taking the newer version.
 * - A write is sent once. After a lost answer or a conflict nothing more can be sent until the list was read again.
 * - Lost access and leaving the screen drop everything, and late answers find nothing to change.
 * - A hidden tab keeps no appointments and reads none. A form, a question or a sent request waits for the next read.
 */
import type { Outcome } from "@/app/trainer/members/useMembershipAction"
import {
    actionsFor,
    type Clock,
    hourLater,
    isEnded,
    kstClock,
    lastDayOf,
    mondayOf,
    slotLabel,
    slotProblem,
    windowContaining,
} from "./calendar"
import type { Appointment, AppointmentStatus, Decision, PtRole, Slot } from "./contract"
import {
    CHANGED_MESSAGE,
    classifyPtError,
    ENDED_MESSAGE,
    isAccessLost,
    isOutcomeUnknown,
    loadErrorMessage,
    lostMessage,
    type PtErrorKind,
    TOO_LATE_MESSAGE,
    writeErrorMessage,
} from "./errors"
import ptApi from "./ptApi"

/** What the user is asked to confirm. `target` is the appointment exactly as it was shown to them. */
export type Command =
    | { kind: "propose"; slot: Slot }
    | { kind: "reschedule"; target: Appointment; slot: Slot }
    | { kind: Decision; target: Appointment }

/** The form. Its day is the day selected in the calendar. `target` is null for a new appointment. */
export interface Draft {
    target: Appointment | null
    startTime: string
    endTime: string
}

export interface CalendarState {
    clock: Clock
    windowStart: string
    selected: string
    phase: "loading" | "ready" | "error"
    /** Any read in progress, also one behind data that is already shown. */
    reading: boolean
    /** Only appointments of the shown window, and only while the phase is "ready". */
    appointments: Appointment[]
    loadError: string | null
    draft: Draft | null
    command: Command | null
    busy: boolean
    /** The list may not match the server, so the next write waits for a new one. */
    mustRead: boolean
    outcome: Outcome | null
}

export interface PtCalendarOptions {
    accountId: string
    linkId: string
    role: PtRole
    onLost: (message: string) => void
}

const DONE: Record<AppointmentStatus, string> = {
    PENDING: "제안을 보냈어요. 회원이 수락하면 확정돼요.",
    CONFIRMED: "일정을 확정했어요.",
    DECLINED: "제안을 거절했어요.",
    CANCELLED: "일정을 취소했어요.",
}

function initialState(): CalendarState {
    const clock = kstClock()
    return {
        clock,
        windowStart: mondayOf(clock.date),
        selected: clock.date,
        phase: "loading",
        reading: false,
        appointments: [],
        loadError: null,
        draft: null,
        command: null,
        busy: false,
        mustRead: false,
        outcome: null,
    }
}

export const isLocked = (state: CalendarState): boolean => state.busy || state.mustRead || state.phase !== "ready"

export type PtCalendarStore = ReturnType<typeof createPtCalendarStore>

export function createPtCalendarStore({ accountId, linkId, role, onLost }: PtCalendarOptions) {
    let state = initialState()
    const listeners = new Set<() => void>()
    let reading: AbortController | null = null
    /** Changes whenever everything is dropped. A write that answers later compares it and gives up. */
    let visit = 0
    /** From hide() to show(). */
    let hidden = false

    const set = (patch: Partial<CalendarState>) => {
        state = { ...state, ...patch }
        listeners.forEach((listener) => listener())
    }

    const cancelRead = () => {
        reading?.abort()
        reading = null
    }

    const drop = () => {
        cancelRead()
        visit += 1
        set(initialState())
    }

    const lose = (kind: PtErrorKind) => {
        drop()
        onLost(lostMessage(kind))
    }

    const inWindow = (date: string) => date >= state.windowStart && date <= lastDayOf(state.windowStart)

    /** Closes the form and the confirmation, each only when its own appointment is no longer the one that was shown. */
    const closeChanged = (appointments: Appointment[]): Partial<CalendarState> => {
        if (state.busy) return {}
        const changed = (target: Appointment | null | undefined): boolean => {
            if (!target) return false
            const current = appointments.find((item) => item.id === target.id)
            // The list of another page cannot tell. The version sent with the request still protects the appointment.
            return current ? current.version !== target.version : inWindow(target.date)
        }
        const commandChanged = changed(state.command && "target" in state.command ? state.command.target : null)
        const draftChanged = changed(state.draft?.target)
        if (!commandChanged && !draftChanged) return {}
        return {
            command: commandChanged ? null : state.command,
            draft: draftChanged ? null : state.draft,
            outcome: { tone: "danger", text: CHANGED_MESSAGE },
        }
    }

    const read = async () => {
        cancelRead()
        if (hidden) return
        const controller = new AbortController()
        reading = controller
        set({ clock: kstClock(), reading: true, loadError: null, phase: state.phase === "error" ? "loading" : state.phase })
        const { windowStart } = state
        let appointments: Appointment[]
        try {
            appointments = await ptApi.list(accountId, linkId, windowStart, lastDayOf(windowStart), controller.signal)
        } catch (cause) {
            if (reading !== controller) return
            reading = null
            const kind = classifyPtError(cause)
            if (isAccessLost(kind)) {
                lose(kind)
                return
            }
            // Never keep showing appointments whose state is unknown.
            set({ phase: "error", reading: false, appointments: [], draft: null, command: null, loadError: loadErrorMessage(kind) })
            return
        }
        if (reading !== controller) return
        reading = null
        set({ phase: "ready", reading: false, mustRead: false, appointments, ...closeChanged(appointments) })
    }

    const isAllowed = (command: Command, clock: Clock): boolean => {
        if (command.kind === "propose") return role === "TRAINER" && slotProblem(command.slot, clock) === null
        if (!actionsFor(role, command.target, clock).includes(command.kind)) return false
        return command.kind !== "reschedule" || slotProblem(command.slot, clock, command.target) === null
    }

    const send = (command: Command): Promise<Appointment> => {
        switch (command.kind) {
            case "propose":
                return ptApi.propose(accountId, linkId, command.slot)
            case "reschedule":
                return ptApi.reschedule(accountId, linkId, command.target, command.slot)
            default:
                return ptApi.decide(accountId, linkId, command.target, command.kind)
        }
    }

    /** Why time refused an action. `target` is null for a new proposal. */
    const refusal = (target: Appointment | null, clock: Clock): Partial<CalendarState> => ({
        clock,
        outcome: { tone: "danger", text: target && isEnded(target, clock) ? ENDED_MESSAGE : TOO_LATE_MESSAGE },
    })

    const ask = (command: Command) => {
        if (isLocked(state)) return
        const clock = kstClock()
        if (isAllowed(command, clock)) set({ clock, command, outcome: null })
        // The form explains its own problem. A button on a card disappears when its time has passed, so say why.
        else set("slot" in command ? { clock } : refusal(command.target, clock))
    }

    return {
        getState: () => state,
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        start: () => void read(),
        stop: drop,

        /** A write reads the list again when it ends, so a refresh during one has nothing to add. */
        refresh: () => {
            if (!state.busy) void read()
        },

        /** Also drops a result that was already on screen. One that arrives while hidden stays, to be told on return. */
        hide: () => {
            hidden = true
            cancelRead()
            set({ phase: "loading", reading: false, appointments: [], outcome: null })
        },
        show: () => {
            if (!hidden) return
            hidden = false
            if (!state.busy) void read()
        },

        /** Time alone takes actions away: an appointment that ended can no longer be moved or cancelled. */
        tick: () => {
            const clock = kstClock()
            if (clock.time !== state.clock.time || clock.date !== state.clock.date) set({ clock })
        },

        /** Turns to the page that contains the day when it is not on screen. */
        select: (date: string) => {
            const clock = kstClock()
            const windowStart = windowContaining(state.windowStart, date)
            if (windowStart === state.windowStart) {
                set({ clock, selected: date })
                return
            }
            set({ clock, selected: date, windowStart, phase: "loading", appointments: [] })
            void read()
        },

        openDraft: (target: Appointment | null) => {
            const clock = kstClock()
            if (isLocked(state) || role !== "TRAINER") return
            if (target && !actionsFor(role, target, clock).includes("reschedule")) {
                set(refusal(target, clock))
                return
            }
            set({ clock, draft: { target, startTime: target?.startTime ?? "", endTime: target?.endTime ?? "" }, outcome: null })
        },
        editDraft: (patch: Partial<Pick<Draft, "startTime" | "endTime">>) => {
            if (!state.draft) return
            const draft = { ...state.draft, ...patch }
            // A time input reports 19:03 on the way to 19:30, so the suggested end follows until the user sets another.
            if (patch.startTime && (!draft.endTime || draft.endTime === hourLater(state.draft.startTime))) draft.endTime = hourLater(patch.startTime)
            set({ clock: kstClock(), draft })
        },
        closeDraft: () => set({ draft: null }),
        submitDraft: () => {
            if (!state.draft) return
            const { target, startTime, endTime } = state.draft
            const slot = { date: state.selected, startTime, endTime }
            ask(target ? { kind: "reschedule", target, slot } : { kind: "propose", slot })
        },

        ask,
        /** Closing while the request runs would look like a cancellation but not be one. */
        close: () => {
            if (!state.busy) set({ command: null })
        },

        /** The only place that writes. Call it from the confirmation button. */
        confirm: async (): Promise<void> => {
            const { command } = state
            if (!command || isLocked(state)) return
            const clock = kstClock()
            if (!isAllowed(command, clock)) {
                set({ ...refusal("target" in command ? command.target : null, clock), command: null })
                return
            }
            cancelRead()
            const own = visit
            set({ busy: true, reading: false, outcome: null })
            const fromDraft = "slot" in command
            try {
                const saved = await send(command)
                if (own !== visit) return
                const others = state.appointments.filter((item) => item.id !== saved.id)
                set({
                    busy: false,
                    command: null,
                    draft: fromDraft || state.draft?.target?.id === saved.id ? null : state.draft,
                    appointments: inWindow(saved.date) && !hidden ? [...others, saved] : others,
                    outcome: { tone: "info", text: `${slotLabel(saved)} · ${DONE[saved.status]}` },
                })
            } catch (cause) {
                if (own !== visit) return
                const kind = classifyPtError(cause)
                if (isAccessLost(kind)) {
                    lose(kind)
                    return
                }
                const unknown = isOutcomeUnknown(kind)
                // Not done, and another request changed something or is about to.
                const overtaken = kind === "conflict" || kind === "busy"
                // The page that is read next does not contain the appointment, so its new version would stay unknown.
                const outOfSight = overtaken && command.kind === "reschedule" && !inWindow(command.target.date)
                set({
                    busy: false,
                    command: null,
                    // A form that is still filled in after an unknown outcome is one tap away from a second request.
                    draft: fromDraft && (unknown || outOfSight) ? null : state.draft,
                    mustRead: unknown || overtaken,
                    outcome: { tone: "danger", text: writeErrorMessage(command.kind, kind) },
                })
            }
            void read()
        },
    }
}
