/**
 * /api/trainer/help/** client. Only `ask` sends typed words: in the body, never in an address, once per press, and without
 * what identifies somebody. A search takes a loaded guide and sends that guide's own title, and a member question takes one
 * topic code. Nothing here logs, caches or stores.
 */
import { kstClock } from "@/app/pt-calendar/calendar"
import AxiosController from "@/lib/axios/AxiosController"
import { aiRequestConfig } from "@/lib/axios/requestPolicy"
import { isDemoMode } from "@/utils/demoMode"
import { actAsTrainer } from "../actingRole"
import { parseLinks, parseMe, type TrainerLink, type TrainerMe } from "../contract"
import { runForAccount } from "../session"
import {
    type CoachAnswer,
    type CoachContext,
    type Guide,
    type GuideList,
    type Insight,
    type InsightTopic,
    MAX_HISTORY,
    MAX_QUESTION_LENGTH,
    parseCoachAnswer,
    parseGuides,
    parseInsight,
    parseSearch,
} from "./helpContract"
import { isHelpEnabled } from "./helpRoutes"

const BASE = "/api/trainer/help"

/** An answer can cross midnight, and a device clock can be a little off. After this, another week or month is a wrong answer. */
const MIDNIGHT_GRACE_MS = 5 * 60_000

const DASH = "[\\p{Pd}\\u2212]"
/** Inside a phone number: "010-1234-5678", "010.1234.5678", "+82 (0)10 1234 5678". */
const GAP = "[\\p{Pd}\\u2212.()\\s]{0,3}"
/** Where a number starts. A look-behind would not run in Safari before 16.4, so what stands before it is group 1 and stays. */
const START = "(^|[^\\d])"
const pattern = (source: string) => new RegExp(source, "giu")

/**
 * What tells who somebody is, apart from a name: addresses, accounts and long numbers. A trainer can paste any of it into a
 * question, and an outside model may read the question. These are guesses by shape, so an address of a house or a number of
 * 8 digits is missed. Dates ("2026-12-01", "20261201-20261207"), weights and lists of sets stay: questions are about them.
 */
const PRIVATE: [RegExp, string][] = [
    // Before the links: the part after the @ looks like one.
    [pattern("[\\p{L}\\p{N}._%+-]+@[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*\\.[a-z]{2,}"), "(메일)"],
    [pattern("(?:https?://|www\\.|(?:[a-z\\d-]+\\.)+[a-z]{2,}/)\\S+"), "(링크)"],
    // "@name". But "@RPE8" and "5x5@80kg" are how a set is written.
    [pattern("(^|[^a-z\\d])@(?!rpe|rir)[a-z_][\\w.]{2,}"), "$1(계정)"],
    // A resident number, also with its end hidden or left out.
    [pattern(`${START}\\d{6}(?:\\s?${DASH}\\s?\\d(?:\\d{6}|\\d*[*●]+)?|\\s\\d{7})(?![\\d*●])`), "$1(번호)"],
    [pattern(`${START}\\(?(?:\\+?82${GAP}0?${GAP}|0)(?:1[016-9]|2|[3-8]\\d{1,2})${GAP}\\d{3,4}${GAP}\\d{4}(?!\\d)`), "$1(번호)"],
    // A card. With spaces only if it starts like one, because "1800 1900 2000 2100" can be four days of calories.
    [pattern(`\\d{4}(?:${DASH}\\d{4}){3}|[3-69]\\d{3}(?:\\s\\d{4}){3}(?!\\d)`), "(번호)"],
    // A bank account: at least three groups, and one of them is long.
    [pattern(`(?:\\d{2,}${DASH}\\d{2,}${DASH}\\d{6,}|\\d{2,}${DASH}\\d{6,}${DASH}\\d{2,}|\\d{6,}${DASH}\\d{2,}${DASH}\\d{2,})(?:${DASH}\\d+)*`), "(번호)"],
    [pattern("\\d{9,}"), "(번호)"],
]

function withoutPrivate(text: string): string {
    // "０１０" is "010" for whoever reads it. The length stays.
    const plain = text.replace(/[\uff01-\uff5e]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - 0xfee0))
    return PRIVATE.reduce((rest, [found, standIn]) => rest.replace(found, standIn), plain)
}

export interface CoachQuestion {
    /** Without the names that were found in it, see helpNames.ts. Other private details are taken out here. */
    question: string
    /** The member who is selected right now. The server checks the link again for every question. */
    linkId: string | null
    context: CoachContext | null
    /** Of the answers about this same member, oldest first and ending with the context. */
    history?: readonly CoachContext[]
}

const codesOf = ({ topic, period }: CoachContext): CoachContext => ({ topic, period })

/** Nothing leaves the browser when the feature is off or in demo mode. */
async function run<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    if (!isHelpEnabled() || isDemoMode()) throw new Error("help unavailable")
    return runForAccount(accountId, request)
}

const helpApi = {
    /** The role to show here, where the owner can be a trainer. */
    me: (accountId: string, signal?: AbortSignal): Promise<TrainerMe> =>
        run(accountId, async () => {
            const get = (path: string) => AxiosController.get<unknown>(path, { signal })
            return actAsTrainer(parseMe(await get("/api/trainer/me")), get)
        }),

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

    /**
     * Has no `requestId`: with one, the shared client would send the question again by itself after renewing a login. The body
     * is written out field by field, so nothing that was said before can come along: of an earlier answer, only two codes.
     */
    ask: (accountId: string, { question, linkId, context, history }: CoachQuestion, signal?: AbortSignal): Promise<CoachAnswer> =>
        run(accountId, async () => {
            const body = {
                // Cut last: half of a number would not be recognized.
                question: withoutPrivate(question).slice(0, MAX_QUESTION_LENGTH),
                linkId,
                ...(context && { context: codesOf(context) }),
                ...(context && linkId && history?.length && { history: history.slice(-MAX_HISTORY).map(codesOf) }),
            }
            return parseCoachAnswer(await AxiosController.post<unknown>(`${BASE}/ask`, body, aiRequestConfig({ signal })))
        }),
}

export default helpApi
