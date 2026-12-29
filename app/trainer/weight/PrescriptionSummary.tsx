import { Tag } from "@/components/ui"
import type { PrescriptionBody } from "./weightApi"
import { describePrescription } from "./weightModel"

/** The one rendering of a prescription, so the member sees what the trainer sees. */
export function PrescriptionSummary({ name, item, today }: { name: string; item: PrescriptionBody; today: string }) {
    const { main, details, deload, note } = describePrescription(item, today)
    return (
        <div className="min-w-0">
            <p className="text-body-sm font-bold break-words text-ink-2">{name}</p>
            <p className="mt-0.5 text-title-sm font-bold text-ink tabular-nums">{main}</p>
            {details.length > 0 && <p className="mt-0.5 text-body-sm text-ink-2 tabular-nums">{details.join(" · ")}</p>}
            {deload && (
                <p className="mt-2">
                    <Tag className={deload.active ? "bg-tint text-ink tabular-nums" : "tabular-nums"}>{deload.text}</Tag>
                </p>
            )}
            {note && <p className="mt-2 text-body-sm break-words whitespace-pre-wrap text-ink">{note}</p>}
        </div>
    )
}
