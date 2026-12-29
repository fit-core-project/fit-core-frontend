"use client"

import { useRef, useState } from "react"
import { enterPersona, PersonaEnterError } from "@/lib/persona/enter"
import type { Persona } from "@/lib/persona/persona"
import { ENTER_FAILED } from "./personaCopy"

/** One role at a time. `opening` stays set after a success, because the next page is already loading. */
export function useEnterPersona() {
    const [opening, setOpening] = useState<Persona | null>(null)
    const [failure, setFailure] = useState<string | null>(null)
    /** A second press can come before the next render. */
    const running = useRef(false)

    const enter = async (persona: Persona) => {
        if (running.current) return
        running.current = true
        setFailure(null)
        setOpening(persona)
        try {
            await enterPersona(persona)
        } catch (cause) {
            running.current = false
            setOpening(null)
            setFailure(ENTER_FAILED[cause instanceof PersonaEnterError ? cause.reason : "unavailable"])
        }
    }

    return { opening, failure, enter }
}
