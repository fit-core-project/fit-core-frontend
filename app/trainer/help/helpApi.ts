/**
 * /api/trainer/help/** client. Only `ask` sends typed words: in the body, never in an address, and once per press. A
 * search takes a loaded guide and sends that guide's own title, and a member question takes one topic code. Nothing here
 * logs, caches or stores.
 */
import { kstClock } from "@/app/pt-calendar/calendar"
import AxiosController from "@/lib/axios/AxiosController"
import { aiRequestConfig } from "@/lib/axios/requestPolicy"
import { isDemoMode } from "@/utils/demoMode"
import { parseLinks, parseMe, type TrainerLink, type TrainerMe } from "../contract"
import { runForAccount } from "../session"
import {
    type CoachAnswer,
    type CoachContext,
    type Guide,
    type GuideList,
    type Insight,
    type InsightTopic,
    parseCoachAnswer,
    parseGuides,
    parseInsight,
    parseSearch,
} from "./helpContract"
import { isHelpEnabled } from "./helpRoutes"

const BASE = "/api/trainer/help"

/** An answer can cross midnight, and a device clock can be a little off. After this, another week or month is a wrong answer. */
const MIDNIGHT_GRACE_MS = 5 * 60_000

export interface CoachQuestion {
    /** Without the names that were found in it, see helpNames.ts. */
    question: string
    /** The member who is selected right now. The server checks the link again for every question. */
    linkId: string | null
    context: CoachContext | null
    history?: CoachContext[]
}

/** Nothing leaves the browser when the feature is off or in demo mode. */
async function run<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    if (!isHelpEnabled() || isDemoMode()) throw new Error("help unavailable")
    return runForAccount(accountId, request)
}

const helpApi = {
    me: (accountId: string, signal?: AbortSignal): Promise<TrainerMe> =>
        run(accountId, async () => parseMe(await AxiosController.get<unknown>("/api/trainer/me", { signal }))),

    links: (accountId: string, signal?: AbortSignal): Promise<TrainerLink[]> =>
        run(accountId, async () => parseLinks(await AxiosController.get<unknown>("/api/trainer/links", { signal }))),

    guides: (accountId: string, signal?: AbortSignal): Promise<GuideList> =>
        run(accountId, async () => parseGuides(await AxiosController.get<unknown>(`${BASE}/guides`, { signal }))),

    search: (accountId: string, guide: Guide, signal?: AbortSignal): Promise<Guide[]> =>
        run(accountId, async () => parseSearch(await AxiosController.post<unknown>(`${BASE}/search`, { question: guide.title }, { signal }))),

    /** The link id in the path is the opaque id the contract asks for. This page never writes it into its own address. */
    insight: (accountId: string, linkId: string, topic: InsightTopic, signal?: AbortSignal): Promise<Insight> =>
        run(accountId, async () => {
            const data = await AxiosController.post<unknown>(`${BASE}/links/${encodeURIComponent(linkId)}/insights`, { topic }, { signal })
            const now = Date.now()
            const around = [now - MIDNIGHT_GRACE_MS, now + MIDNIGHT_GRACE_MS].map((time) => kstClock(time).date)
            return parseInsight(data, topic, kstClock(now).date, around)
        }),

    /** Has no `requestId`: with one, the shared client would send the question again by itself after renewing a login. */
    ask: (accountId: string, { question, linkId, context, history }: CoachQuestion, signal?: AbortSignal): Promise<CoachAnswer> =>
        run(accountId, async () => {
            const body = {
                question,
                linkId,
                ...(context && { context: { topic: context.topic, period: context.period } }),
                ...(context && linkId && history?.length ? { history: history.slice(-3).map(({ topic, period }) => ({ topic, period })) } : {}),
            }
            return parseCoachAnswer(await AxiosController.post<unknown>(`${BASE}/ask`, body, aiRequestConfig({ signal })))
        }),
}

export default helpApi
