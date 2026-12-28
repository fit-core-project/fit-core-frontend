import { mealLabel, setTypeLabel } from "@/utils/displayLabels"
import type { ShareContent } from "./sharesApi"
import { dayText, setText } from "./shareText"

/**
 * The one rendering of shared content. The member's preview and the trainer's screen both use it,
 * so what was approved is what is shown.
 */
export default function ShareContentView({ content }: { content: ShareContent }) {
    const { food } = content
    const day = dayText(content.date)
    return (
        <div className="flex flex-col gap-3 text-body-sm">
            {(day || content.minutes != null) && (
                <p className="text-ink-2 tabular-nums">
                    {[day, content.minutes != null ? `${content.minutes}분` : null].filter(Boolean).join(" · ")}
                </p>
            )}
            {content.exercises?.map((exercise, index) => (
                <div key={index} className="rounded-control bg-surface p-3">
                    <p className="font-bold text-ink break-words">{exercise.name}</p>
                    <ol className="mt-1 flex flex-col gap-0.5 text-ink-2 tabular-nums">
                        {exercise.sets.map((set) => (
                            <li key={set.setIndex}>
                                {set.setIndex}세트 {setTypeLabel(set.setType)} · {setText(set)}
                            </li>
                        ))}
                    </ol>
                </div>
            ))}
            {food && (
                <div className="rounded-control bg-surface p-3">
                    <p className="font-bold text-ink break-words">{food.name}</p>
                    <p className="mt-1 text-ink-2 tabular-nums">
                        {[mealLabel(food.mealType), food.amountG != null ? `${food.amountG}g` : null, `${food.kcal}kcal`]
                            .filter(Boolean)
                            .join(" · ")}
                    </p>
                    <p className="text-ink-2 tabular-nums">
                        탄수화물 {gram(food.carbsG)} · 단백질 {gram(food.proteinG)} · 지방 {gram(food.fatG)}
                    </p>
                </div>
            )}
        </div>
    )
}

const gram = (value: number | null) => (value == null ? "기록 없음" : `${value}g`)
