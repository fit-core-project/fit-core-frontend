/**
 * Every request of the PT screen. All of them go through `session.call`, which asks the server first whether it still
 * answers as this persona. The app's own PT and sharing clients are not used: they send as the real signed-in account.
 */
import { lastDayOf, kstClock } from "@/app/pt-calendar/calendar"
import {
    type Appointment,
    type Decision,
    parseAppointment,
    parseAppointments,
    type Slot,
} from "@/app/pt-calendar/contract"
import { parseSummary, type SessionWrite } from "@/app/pt-sessions/ptSessionContract"
import { parseLinks } from "@/app/trainer/contract"
import type { MemberShare, ShareConsent, SharePreview } from "@/app/trainer/shares/sharesApi"
import type { WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import type { DietLogRequest } from "@/types/project"
import type { PersonaSession } from "../_lib/sandboxSession"
import {
    parseApprovedShare,
    parseCatalog,
    parseConsents,
    parseCreatedMeal,
    parseCreatedMeals,
    parseCreatedWorkout,
    parseDiet,
    parseMeals,
    parseMemberShares,
    parseReceivedShare,
    parseReceivedShares,
    parseShareConsent,
    parseSharePreview,
    parseWorkouts,
    type RecordRef,
} from "./parse"

/** This screen registers lessons and settles them. It has no correction of a past event. */
export type LessonWrite = Exclude<SessionWrite, { kind: "REVERSAL" }>

export interface Sharing {
    consent: ShareConsent
    shares: MemberShare[]
}

const appointments = (linkId: string) => `/api/trainer/pt/links/${linkId}/appointments`
const sessions = (linkId: string) => `/api/trainer/pt/links/${linkId}/sessions`
const SHARES = "/api/trainer/shares"
const consentOf = (linkId: string) => `${SHARES}/links/${linkId}/consent`
const received = (linkId: string) => `${SHARES}/received/${linkId}`
const CONSENTS = "/api/trainer/privacy/consents"

const nothing = () => undefined

export function createPtApi({ call }: Pick<PersonaSession, "call">) {
    return {
        links: () => call("GET", "/api/trainer/links", parseLinks),

        /** From today in Korea, for as many days as one request may ask for. */
        appointments: (linkId: string) => {
            const from = kstClock().date
            const to = lastDayOf(from)
            return call("GET", `${appointments(linkId)}?from=${from}&to=${to}`, (data) =>
                parseAppointments(data, linkId, from, to),
            )
        },
        propose: (linkId: string, { date, startTime, endTime }: Slot) =>
            call("POST", appointments(linkId), (data) => parseAppointment(data, linkId), {
                body: { date, startTime, endTime },
            }),
        decide: (linkId: string, { id, version }: Appointment, decision: Decision) =>
            call("POST", `${appointments(linkId)}/${id}/${decision}`, (data) => parseAppointment(data, linkId, id), {
                body: { version },
            }),

        summary: (linkId: string) =>
            call("GET", `${sessions(linkId)}/summary`, (data) => parseSummary(data, linkId)),
        /** Sending the same object again is a replay, which the server never applies twice. */
        write: (linkId: string, write: LessonWrite) =>
            call(
                "POST",
                write.kind === "GRANT"
                    ? `${sessions(linkId)}/grants`
                    : `${sessions(linkId)}/appointments/${write.appointmentId}/outcome`,
                (data) => parseSummary(data, linkId),
                { body: write.body },
            ),

        // Member
        consents: () => call("GET", CONSENTS, parseConsents),
        grantSensitive: (version: string) =>
            call("PUT", `${CONSENTS}/SENSITIVE`, parseConsents, { body: { version, confirmed: true } }),
        sharing: async (linkId: string): Promise<Sharing> => {
            const [consent, shares] = await Promise.all([
                call("GET", consentOf(linkId), (data) => parseShareConsent(data, linkId)),
                call("GET", `${SHARES}/links/${linkId}`, parseMemberShares),
            ])
            return { consent, shares }
        },
        grantSharing: (linkId: string, noticeVersion: string) =>
            call("PUT", consentOf(linkId), (data) => parseShareConsent(data, linkId), {
                body: { noticeVersion, confirmed: true },
            }),
        withdrawSharing: (linkId: string) => call("DELETE", consentOf(linkId), nothing),
        workouts: (page: number) => call("GET", `/api/workouts/recent?page=${page}&size=10`, parseWorkouts),
        diet: (date: string) =>
            call("GET", `/api/diet-logs/summary?date=${date}`, (data) => parseDiet(data, date)),
        /** The same day with amounts and nutrients, for the diet tab. */
        meals: (date: string) => call("GET", `/api/diet-logs/summary?date=${date}`, (data) => parseMeals(data, date)),
        exercises: () => call("GET", "/api/exercises/catalog", parseCatalog),
        /** The server takes no request id here or for a meal, so sending one again would store it twice. */
        createWorkout: (body: WorkoutSaveRequest) => call("POST", "/api/workouts", parseCreatedWorkout, { body }),
        createMeal: (body: DietLogRequest) => call("POST", "/api/diet-logs", parseCreatedMeal, { body: [body] }),
        /** One request for all of them: the server stores the whole list or nothing. */
        createMeals: (body: DietLogRequest[]) =>
            call("POST", "/api/diet-logs", (data) => parseCreatedMeals(data, body.length), { body }),
        preview: (linkId: string, asked: RecordRef) =>
            call("POST", `${SHARES}/preview`, (data) => parseSharePreview(data, linkId, asked), {
                body: { linkId, itemType: asked.itemType, itemId: asked.itemId },
            }),
        /** Exactly what the member saw and approved: the server refuses when the record changed since. */
        share: (preview: SharePreview) => {
            const { linkId, itemType, itemId, previewHash, noticeVersion } = preview
            return call("POST", SHARES, (data) => parseApprovedShare(data, preview), {
                body: { linkId, itemType, itemId, previewHash, noticeVersion, confirmed: true },
            })
        },
        stopShare: (shareId: string) => call("DELETE", `${SHARES}/${shareId}`, nothing),

        // Trainer
        received: (linkId: string) => call("GET", received(linkId), parseReceivedShares),
        receivedOne: (linkId: string, shareId: string) =>
            call("GET", `${received(linkId)}/${shareId}`, (data) => parseReceivedShare(data, shareId)),
    }
}

export type PtApi = ReturnType<typeof createPtApi>
