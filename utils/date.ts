const KST_OFFSET_MS = 9 * 60 * 60 * 1000

/** The Korean calendar day (YYYY-MM-DD) of a moment. */
export function kstDayOf(ms: number): string {
    return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10)
}

export function getKstToday(now: number = Date.now()): string {
    return kstDayOf(now)
}

/** "12월 28일" from YYYY-MM-DD. Not parsed as a Date, which would shift it by timezone. */
export function koreanDay(ymd: string): string {
    const [, month, day] = ymd.slice(0, 10).split("-")
    return `${Number(month)}월 ${Number(day)}일`
}

/** The calendar day `days` after (or, negative, before) YYYY-MM-DD. */
export function addDays(ymd: string, days: number): string {
    const date = new Date(`${ymd}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
}

/** YYYY-MM-DD for a calendar date. A Date uses its local date parts; toISOString would shift it to UTC. */
export function toYmd(value: string | Date): string {
    if (typeof value === "string") return value.slice(0, 10)
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}
