"use client"

import { useSyncExternalStore } from "react"
import { getPersonaPage, OWNER_PAGE, subscribePersona, type PersonaPage } from "@/lib/persona/page"

/** Who this page belongs to. The server cannot know, so its markup is that of an ordinary page. */
export const usePersonaPage = (): PersonaPage => useSyncExternalStore(subscribePersona, getPersonaPage, () => OWNER_PAGE)
