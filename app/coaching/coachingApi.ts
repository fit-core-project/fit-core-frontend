import AxiosController from "@/lib/axios/AxiosController"
import { isDemoMode } from "@/utils/demoMode"
import { isCoachingEnabled } from "@/app/coaching/coachingLogic"
import { actAsTrainer } from "@/app/trainer/actingRole"
import type {
    CheckIn,
    CheckInScores,
    CoachingComment,
    CoachingSchedule,
    CoachingThread,
    NoticeList,
    ScheduleAction,
    ScheduleBoard,
    TrainerLink,
    TrainerMe,
    WeeklyReport,
} from "@/app/coaching/coachingTypes"

const BASE = "/api/trainer/coaching"

/** Nothing leaves the browser when the feature is off or in demo mode. Responses are never cached or stored. */
function guard(): void {
    if (!isCoachingEnabled() || isDemoMode()) throw new Error("coaching unavailable")
}

const linkPath = (linkId: string) => `${BASE}/links/${encodeURIComponent(linkId)}`
const commentsPath = (linkId: string, shareId: string) => `${linkPath(linkId)}/shares/${encodeURIComponent(shareId)}/comments`

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
    guard()
    return AxiosController.get<T>(path, { signal })
}

const coachingApi = {
    /** The role to show here, where the owner can be a trainer. */
    me: async (signal?: AbortSignal) => actAsTrainer(await read<TrainerMe>("/api/trainer/me", signal), (path) => read<unknown>(path, signal)),
    links: (signal?: AbortSignal) => read<TrainerLink[]>("/api/trainer/links", signal),

    threads: (linkId: string, signal?: AbortSignal) => read<CoachingThread[]>(`${linkPath(linkId)}/threads`, signal),
    comments: (linkId: string, shareId: string, signal?: AbortSignal) => read<CoachingComment[]>(commentsPath(linkId, shareId), signal),
    addComment: async (
        linkId: string,
        shareId: string,
        request: { requestId: string; parentId: string | null; body: string },
    ): Promise<CoachingComment> => {
        guard()
        return AxiosController.post<CoachingComment>(commentsPath(linkId, shareId), request)
    },
    deleteComment: async (linkId: string, shareId: string, commentId: string): Promise<void> => {
        guard()
        await AxiosController.delete<void>(`${commentsPath(linkId, shareId)}/${encodeURIComponent(commentId)}`)
    },

    schedules: (linkId: string, signal?: AbortSignal) => read<ScheduleBoard>(`${linkPath(linkId)}/schedules`, signal),
    propose: async (
        linkId: string,
        request: { requestId: string; copyId: string; plannedDates: string[] },
    ): Promise<CoachingSchedule> => {
        guard()
        return AxiosController.post<CoachingSchedule>(`${linkPath(linkId)}/schedules`, request)
    },
    /** Call only from a button the user pressed after seeing what it does: `confirmed` is always true here. */
    decide: async (linkId: string, scheduleId: string, action: ScheduleAction): Promise<CoachingSchedule> => {
        guard()
        return AxiosController.post<CoachingSchedule>(`${linkPath(linkId)}/schedules/${encodeURIComponent(scheduleId)}/decision`, {
            action,
            confirmed: true,
        })
    },

    notices: (signal?: AbortSignal) => read<NoticeList>(`${BASE}/notices`, signal),
    readNotice: async (noticeId: string): Promise<void> => {
        guard()
        await AxiosController.post<void>(`${BASE}/notices/${encodeURIComponent(noticeId)}/read`)
    },

    weeklyReports: (weeks: number, signal?: AbortSignal) => read<WeeklyReport[]>(`${BASE}/me/weekly-reports?weeks=${weeks}`, signal),
    checkIns: (signal?: AbortSignal) => read<CheckIn[]>(`${BASE}/me/check-ins`, signal),
    saveCheckIn: async (date: string, scores: CheckInScores, confirmed: boolean): Promise<CheckIn> => {
        guard()
        return AxiosController.put<CheckIn>(`${BASE}/me/check-ins/${encodeURIComponent(date)}`, { ...scores, confirmed })
    },
    deleteCheckIn: async (date: string): Promise<void> => {
        guard()
        await AxiosController.delete<void>(`${BASE}/me/check-ins/${encodeURIComponent(date)}`)
    },
    deleteAllCheckIns: async (): Promise<void> => {
        guard()
        await AxiosController.delete<void>(`${BASE}/me/check-ins`)
    },
}

export default coachingApi
