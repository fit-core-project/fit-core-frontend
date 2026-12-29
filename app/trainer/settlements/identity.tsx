import type { PtRole } from "@/app/pt-calendar/contract"
import type { Settlement } from "./settlementContract"
import type { SettlementState } from "./settlementStore"
import { linkNumber, momentLabel, partnerName, startLabel, STOP_LABEL } from "./settlementText"

type Fact = [label: string, value: string]

/** Everything that tells one link from another. Two links can be with the same person, or with two of the same name. */
export interface LinkIdentity {
    name: string
    number: string
    /** Needs the figures of the link, so an open request for one that is not loaded has just its name and number. */
    period: (settlement: Settlement) => Fact[]
}

export type Identify = (link: Pick<Settlement, "linkId" | "applicationId">) => LinkIdentity

export const rowId = (linkId: string): string => `settlement-${linkId}`

export function identifier(role: PtRole, { links, partners, detail }: SettlementState): Identify {
    const ids = new Set(links.items.map(({ linkId }) => linkId))
    if (detail) ids.add(detail.linkId)
    return ({ linkId, applicationId }) => {
        const partner = partners?.get(applicationId)
        return {
            name: partnerName(role, partner),
            number: linkNumber(linkId, ids),
            period: (settlement) => [
                ["연결 시작", startLabel(settlement, partner)],
                [STOP_LABEL[settlement.state], momentLabel(settlement.stoppedAt)],
            ],
        }
    }
}

/** Label and value side by side. A value wraps under itself. */
export function Facts({ items }: { items: Fact[] }) {
    return (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm">
            {items.map(([label, value]) => (
                <div key={label} className="contents">
                    <dt className="text-ink-2">{label}</dt>
                    <dd className="font-medium break-words text-ink tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    )
}
