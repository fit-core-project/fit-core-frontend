"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ChevronRight, Eye } from "lucide-react"
import { trainerSharesEnabled } from "@/app/trainer/shares/enabled"
import { type MemberShare, sharesApi } from "@/app/trainer/shares/sharesApi"
import { instantDayText } from "@/app/trainer/shares/shareText"
import { useLoginKey } from "@/hooks/useLogin"
import { isDemoMode } from "@/utils/demoMode"

type Shared = { alias: string; items: Pick<MemberShare, "shareId" | "expiresAt">[] }

/**
 * What a trainer can see right now, and until when: a week of meals is shared with one press and easily forgotten.
 * Nothing shared, or not known for sure, shows nothing: the sharing page is the place that explains a failure.
 */
export default function ActiveSharesNote() {
    const login = useLoginKey()
    if (!trainerSharesEnabled() || !login || isDemoMode()) return null
    // A different account starts from nothing.
    return <Note key={login} />
}

function Note() {
    const [shared, setShared] = useState<Shared[]>([])

    useEffect(() => {
        let cancelled = false
        const load = async () => {
            // For a trainer the same list holds the members.
            const { role } = await sharesApi.me()
            const links = cancelled || role !== "MEMBER" ? [] : await sharesApi.links()
            // One list that cannot be read would make the count wrong, so it fails as a whole.
            const lists = cancelled ? [] : await Promise.all(links.map(({ linkId }) => sharesApi.mine(linkId)))
            const now = Date.now()
            return lists
                .map((items, index) => ({ alias: links[index].partnerAlias, items: items.filter((item) => Date.parse(item.expiresAt) > now) }))
                .filter(({ items }) => items.length > 0)
        }
        load()
            .then((found) => !cancelled && setShared(found))
            .catch(() => {})
        return () => {
            cancelled = true
        }
    }, [])

    if (shared.length === 0) return null
    const items = shared.flatMap((entry) => entry.items)
    const ends = items.map((item) => item.expiresAt).sort((a, b) => Date.parse(a) - Date.parse(b))
    const [first, last] = [instantDayText(ends[0]), instantDayText(ends[ends.length - 1])]
    return (
        <Link href="/trainer/shares" className="flex min-h-14 items-center gap-3 rounded-panel bg-surface px-4 py-3 hover:bg-hairline">
            <Eye className="size-5 shrink-0 text-ink-2" aria-hidden />
            <span className="min-w-0 flex-1">
                <span className="block break-words text-body-sm font-bold text-ink tabular-nums">
                    {shared.length === 1 ? `${shared[0].alias} 트레이너와` : `트레이너 ${shared.length}명과`} 기록 {items.length}개 공유 중
                </span>
                <span className="block text-caption text-ink-2 tabular-nums">
                    {first === last ? `${last}까지 보여요.` : `${first}부터 차례로 끝나고, 마지막은 ${last}까지 보여요.`}
                </span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
        </Link>
    )
}
