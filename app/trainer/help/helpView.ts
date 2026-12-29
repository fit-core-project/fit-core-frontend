import { createContext } from "react"

/** On a narrow screen one of these is visible at a time. On a wide one all of them are, and changing this shows nothing new. */
export type HelpView = "chat" | "members" | "guides"

/** For what sits deep inside an answer and points at something in another view. */
export const ShowView = createContext<(view: HelpView) => void>(() => {})
