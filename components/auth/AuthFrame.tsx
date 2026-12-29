"use client"

import { useEffect, useRef, type ReactNode } from "react"
import Image from "next/image"
import Wordmark from "@/app/components/Wordmark"

interface AuthFrameProps {
    title: string
    body?: ReactNode
    /** The line on the photo. */
    line?: ReactNode
    /** Names the step. A new one moves the focus to the title, so a screen reader hears that the form has changed. */
    step?: string
    /** This screen takes the place of the one with the button just used, so the focus has to come along. */
    replacesScreen?: boolean
    children: ReactNode
}

/** The screens before a login: a photo beside the form on a wide screen, above it on a phone. */
export default function AuthFrame({ title, body, line, step = "", replacesScreen = false, children }: AuthFrameProps) {
    const heading = useRef<HTMLHeadingElement>(null)
    const shown = useRef(replacesScreen ? null : step)

    useEffect(() => {
        if (shown.current === step) return
        shown.current = step
        document.getElementById("content")?.scrollTo?.({ top: 0 })
        heading.current?.focus({ preventScroll: true })
    }, [step])

    return (
        <main className="grid min-h-full w-full grid-cols-1 grid-rows-[auto_1fr] lg:grid-cols-[1.12fr_1fr] lg:grid-rows-1">
            <div className="relative isolate flex min-h-[clamp(9rem,20dvh,18rem)] flex-col justify-between gap-6 overflow-hidden bg-ink p-6 short:min-h-36 short:gap-3 short:py-4 text-white sm:px-10 lg:min-h-full lg:p-14">
                <Image src="/images/strength.webp" fill priority unoptimized alt="" className="-z-20 object-cover object-[60%_35%]" />
                <div className="absolute inset-0 -z-10 bg-[linear-gradient(35deg,#030f22ef,#030f2210_65%)]" aria-hidden />
                {/* No link: without a login home leads straight back here. */}
                <span className="inline-flex min-h-11 items-center self-start [&_svg]:text-mint">
                    <Wordmark />
                    <span className="ml-2 rounded-md border border-white/50 px-2 py-0.5 text-caption font-semibold text-white">베타</span>
                </span>
                <p className="text-[clamp(1.65rem,4vw,3.8rem)] leading-[1.12] font-extrabold tracking-[-.04em] text-balance">
                    {line ?? (
                        <>
                            오늘의 나에게
                            <br />
                            맞는 운동.
                        </>
                    )}
                </p>
            </div>
            <div className="mx-auto my-auto flex w-full max-w-[29rem] flex-col gap-5 px-5 py-7 pb-[max(1.75rem,env(safe-area-inset-bottom))] short:py-4 sm:px-8 sm:py-10">
                <div>
                    <h1 ref={heading} tabIndex={-1} className="text-headline font-bold text-balance text-ink outline-none">
                        {title}
                    </h1>
                    {body && <p className="mt-1 text-body-sm text-ink-2">{body}</p>}
                </div>
                {children}
            </div>
        </main>
    )
}
