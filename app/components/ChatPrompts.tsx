import Image from "next/image"
import { ArrowUpRight } from "lucide-react"

type Props = {
    image: "meal" | "supplements"
    title: string
    description: string
    examples: readonly string[]
    onSelect: (example: string) => void
}

export default function ChatPrompts({ image, title, description, examples, onSelect }: Props) {
    return (
        <section className="mx-auto my-auto flex w-full max-w-lg flex-col items-center gap-3 py-5 text-center">
            <Image src={`/images/${image}.webp`} unoptimized alt="" width={128} height={128} className="size-28 sm:size-36" />
            <h2 className="text-title font-extrabold">{title}</h2>
            <p className="max-w-[42ch] text-body-sm text-ink-2">{description}</p>
            <div className="mt-4 flex w-full flex-col gap-2">
                {examples.map((example) => (
                    <button
                        key={example}
                        type="button"
                        onClick={() => onSelect(example)}
                        className="flex min-h-13 items-center justify-between gap-2 rounded-control bg-surface px-4 py-3 text-left text-body-sm font-semibold hover:bg-tint"
                    >
                        {example}
                        <ArrowUpRight className="size-4 text-brand" aria-hidden />
                    </button>
                ))}
            </div>
        </section>
    )
}
