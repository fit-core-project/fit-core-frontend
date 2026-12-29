import type { TrainerLink } from "./contract"
import { formatKstDateTime } from "./format"

/** Names repeat. Two people with the same name are told apart by when they were connected. */
export function linkLabels(links: readonly TrainerLink[]): Map<string, string> {
    const labels = new Map<string, string>()
    const used = new Set<string>()
    for (const { linkId, partnerAlias, createdAt } of links) {
        const repeated = links.filter((other) => other.partnerAlias === partnerAlias).length > 1
        const base = repeated ? `${partnerAlias} (${formatKstDateTime(createdAt)} 연결)` : partnerAlias
        let label = base
        for (let n = 2; used.has(label); n++) label = `${base} ${n}`
        used.add(label)
        labels.set(linkId, label)
    }
    return labels
}
