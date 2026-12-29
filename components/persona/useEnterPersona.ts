"use client"

import { useRef, useState } from "react"
import { enterPersona, PersonaEnterError, type EnterFailure } from "@/lib/persona/enter"
import type { Persona } from "@/lib/persona/persona"
import { ENTER_FAILED } from "./personaCopy"

/** One role at a time. `opening` stays set after a success, because the next page is already loading. */
export function useEnterPersona() {
    const [opening, setOpening] = useState<Persona | null>(null)
    const [failure, setFailure] = useState<string | null>(null)
    /** A second press can come before the next render. */
    const running = useRef(false)

    /** Resolves with why no role opened. Null after a success, and for a press while another one was running. */
    const enter = async (persona: Persona, available?: readonly Persona[]): Promise<EnterFailure | null> => {
        if (running.current) return null
        running.current = true
        setFailure(null)
        setOpening(persona)
        try {
            await enterPersona(persona, available)
            return null
        } catch (cause) {
            const reason = cause instanceof PersonaEnterError ? cause.reason : "unavailable"
            running.current = false
            setOpening(null)
            setFailure(ENTER_FAILED[reason])
            return reason
        }
    }

    return { opening, failure, enter }
}
