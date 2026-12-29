/** Shapes of /api/trainer/coaching (see coach-wiring.md). Times are UTC ISO strings, dates are KST YYYY-MM-DD. */
export type CoachingRole = "MEMBER" | "TRAINER"

/** GET /api/trainer/me and /api/trainer/links belong to the core contract (core.md). */
export interface TrainerMe {
    role: "ADMIN" | "TRAINER" | "MEMBER"
    owner?: boolean
    applicationStatus: "NONE" | "PENDING" | "APPROVED" | "REJECTED" | "REVOKED"
}

export interface TrainerLink {
    linkId: string
    partnerAlias: string
    createdAt: string
}

export interface CoachingThread {
    shareId: string
    commentCount: number
    lastCommentAt: string
}

export interface CoachingComment {
    commentId: string
    parentId: string | null
    authorRole: CoachingRole
    mine: boolean
    body: string | null
    deleted: boolean
    createdAt: string
}

export type ScheduleStatus = "PROPOSED" | "ACCEPTED" | "DECLINED" | "WITHDRAWN" | "SUPERSEDED" | "CANCELLED"
export type ScheduleAction = "ACCEPT" | "DECLINE" | "WITHDRAW" | "CANCEL"

export interface CoachingSchedule {
    scheduleId: string
    copyId: string
    status: ScheduleStatus
    plannedDates: string[]
    createdAt: string
    /** Only the member receives this; always null for the trainer. */
    adherence: { dueDays: number; doneDays: number; rate: number | null } | null
}

export interface ScheduleBoard {
    /** False until the invite owner wires AcceptedCopies on the server. */
    available: boolean
    copies: { copyId: string; title: string | null }[]
    schedules: CoachingSchedule[]
}

export interface CoachingNotice {
    noticeId: string
    linkId: string
    kind: string
    targetId: string
    createdAt: string
    read: boolean
}

export interface NoticeList {
    unread: number
    items: CoachingNotice[]
}

export interface WeeklyReport {
    weekStart: string
    weekEnd: string
    inProgress: boolean
    completedDays: number
    validSets: number
    volumeKg: number | null
    plannedDays: number
    dueDays: number
    doneDays: number
    adherenceRate: number | null
    checkInDays: number
    avgEnergy: number | null
    avgSleepQuality: number | null
    avgSoreness: number | null
}

export interface CheckInScores {
    energy: number
    sleepQuality: number
    soreness: number
}

export interface CheckIn extends CheckInScores {
    date: string
}
