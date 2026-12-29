import dietApiClient from "@/lib/api/diet/dietApiClient"
import { addDays } from "@/utils/date"
import { sharesApi, type MemberShare, type ShareItemType, type SharePreview } from "./sharesApi"
import { needsConsentReload, shareErrorCode, shareErrorStatus, shareErrorText } from "./shareText"

/**
 * Several records in one approval. The server only knows single records (POST /preview and POST /shares), so this file
 * does it one by one: every record still gets its own preview and its own share, and the member sees all of them before
 * the one yes. When the server gets a bundle of its own, only `openBundle` and `shareBundle` change.
 */

/** The server's cap for one trainer (its SHARE_LIMIT answer). */
export const MAX_SHARES = 50
const WEEK_DAYS = 7
const AT_ONCE = 3

export type BundleRequest =
    | { itemType: ShareItemType; title: string; itemIds: string[] }
    /** Every meal from `from` to `to`, both included. */
    | { itemType: "DIET"; title: string; from: string; to: string }

export const weekUntil = (day: string) => ({ from: addDays(day, 1 - WEEK_DAYS), to: day })

export interface Bundle {
    previews: SharePreview[]
    /** Records that were gone or changed by the time they were read. */
    skipped: number
    /** Records that did not fit under the cap. */
    leftOut: number
}

/** Runs `job` for all of `list`, a few at a time and in order. The first error ends it. */
async function inOrder<T, R>(list: readonly T[], job: (item: T) => Promise<R>, isStopped: () => boolean): Promise<R[]> {
    const results: R[] = []
    for (let start = 0; start < list.length && !isStopped(); start += AT_ONCE) {
        results.push(...(await Promise.all(list.slice(start, start + AT_ONCE).map(job))))
    }
    return results
}

/** Newest day first, so that the cap cuts the oldest. */
async function idsOf(request: BundleRequest, isStopped: () => boolean): Promise<string[]> {
    if ("itemIds" in request) return request.itemIds
    const days = (await dietApiClient.getDailySummary(request.from, request.to)) ?? []
    const dates = days.filter((day) => day.count > 0).map((day) => day.date).sort().reverse()
    const summaries = await inOrder(dates, dietApiClient.getSummary, isStopped)
    return summaries.flatMap((summary) => summary.items.map((item) => item.id))
}

/** True when the answer is about this one record, so the others can go on. */
const isAboutOneRecord = (error: unknown): boolean => {
    const status = shareErrorStatus(error)
    if (needsConsentReload(error) || shareErrorCode(error) === "SHARE_LIMIT") return false
    return status === 400 || status === 404 || status === 409 || status === 422
}

type OpenOptions = {
    linkId: string
    /** `${itemType}:${itemId}` of what this trainer already sees. */
    shared: ReadonlySet<string>
    onProgress: (done: number, total: number) => void
    isStopped: () => boolean
}

/** Reads what the trainer would see of every record. Shares nothing. */
export async function openBundle(request: BundleRequest, { linkId, shared, onProgress, isStopped }: OpenOptions): Promise<Bundle> {
    const open = (await idsOf(request, isStopped)).filter((id) => !shared.has(`${request.itemType}:${id}`))
    const ids = open.slice(0, Math.max(0, MAX_SHARES - shared.size))
    let done = 0
    const found = await inOrder(
        ids,
        async (id) => {
            try {
                return await sharesApi.preview(linkId, request.itemType, id)
            } catch (error) {
                if (!isAboutOneRecord(error)) throw error
                return null
            } finally {
                if (!isStopped()) onProgress(++done, ids.length)
            }
        },
        isStopped,
    )
    const previews = found.filter((preview) => preview !== null)
    return { previews, skipped: found.length - previews.length, leftOut: open.length - ids.length }
}

export interface BundleResult {
    shared: MemberShare[]
    /** Refused one by one, with the reason. */
    failed: { preview: SharePreview; text: string }[]
    /** Not shared, because everything stopped before their turn. */
    rest: SharePreview[]
    /** Why it stopped. `canContinue`: a lost connection, after which the rest can be tried again. */
    stop: { text: string; canContinue: boolean } | null
}

/**
 * Shares the approved records one after the other.
 * - A record that changed since its preview is left out and named; the others go on.
 * - An ended connection or consent, or a full list, stops everything.
 * - A lost answer stops too: that record may be shared. `continueBundle` reads the list before anything is sent again.
 */
export async function shareBundle(previews: readonly SharePreview[], confirmed: true, onProgress: (done: number) => void): Promise<BundleResult> {
    const result: BundleResult = { shared: [], failed: [], rest: [], stop: null }
    for (const [index, preview] of previews.entries()) {
        try {
            result.shared.push(await sharesApi.share(preview, confirmed))
        } catch (error) {
            const status = shareErrorStatus(error)
            // 404 for a record whose preview just worked: the connection itself has most likely ended.
            if (status !== 404 && isAboutOneRecord(error)) {
                result.failed.push({ preview, text: shareErrorText(error) })
            } else {
                const lost = status === null || status >= 500
                return { ...result, rest: previews.slice(index), stop: { text: shareErrorText(error), canContinue: lost } }
            }
        }
        onProgress(index + 1)
    }
    return result
}

/** After a lost answer: what the server has is taken as shared, and only what is missing is sent. */
export async function continueBundle(
    linkId: string,
    rest: readonly SharePreview[],
    confirmed: true,
    onProgress: (done: number) => void,
): Promise<BundleResult> {
    let mine: MemberShare[]
    try {
        mine = await sharesApi.mine(linkId)
    } catch (error) {
        const status = shareErrorStatus(error)
        return { shared: [], failed: [], rest: [...rest], stop: { text: shareErrorText(error), canContinue: status === null || status >= 500 } }
    }
    const arrived = mine.filter((share) => rest.some((preview) => preview.itemType === share.itemType && preview.itemId === share.itemId))
    const missing = rest.filter((preview) => !arrived.some((share) => share.itemType === preview.itemType && share.itemId === preview.itemId))
    const result = await shareBundle(missing, confirmed, (done) => onProgress(arrived.length + done))
    return { ...result, shared: [...arrived, ...result.shared] }
}
