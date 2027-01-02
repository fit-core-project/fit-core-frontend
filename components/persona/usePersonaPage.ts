"use client"

import { useSyncExternalStore } from "react"
import { getPersonaPage, OWNER_PAGE, type PersonaPage } from "@/lib/persona/page"

/** It is decided before the first render and never changes. */
const never = () => () => {}

/** Whether this tab is quarantined. The server cannot know, so its markup is that of an ordinary page. */
export const usePersonaPage = (): PersonaPage => useSyncExternalStore(never, getPersonaPage, () => OWNER_PAGE)
