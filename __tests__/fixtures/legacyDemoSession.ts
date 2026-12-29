/** Test-only: a browser that still holds a session from the removed demo, with its seeded data. */
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios"

const SEEDED = {
    fitcore_demo_mode: "true",
    fitcore_demo_data_version: "2026-11-17-demo-v5",
    fitcore_demo_profile: JSON.stringify({ nickname: "테스트 모드", painAreas: [{ area: "lower-back", note: "" }] }),
    fitcore_demo_workouts: JSON.stringify([{ id: "demo-workout-1", workoutDate: "2026-11-16", sets: [] }]),
    fitcore_demo_diets: JSON.stringify([{ id: "demo-diet-1", logDate: "2026-11-17", foodName: "잡곡밥", kcal: 315, source: "db" }]),
    fitcore_demo_nutrition_target: JSON.stringify({ kcalGoal: 2000 }),
    fitcore_demo_routine_finals: JSON.stringify([{ routineFinalId: "demo-final-1" }]),
    fitcore_demo_programs: JSON.stringify([{ programId: "demo-program-1", status: "ACTIVE" }]),
}

/** Installs `window.localStorage` holding the old demo's keys. `untouched()` is true while nothing has written to it. */
export function installLegacyDemoSession() {
    const store = new Map<string, string>(Object.entries(SEEDED))
    const localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    }
    Object.assign(globalThis, { window: { localStorage }, localStorage })
    return { store, untouched: () => JSON.stringify(Object.fromEntries(store)) === JSON.stringify(SEEDED) }
}

export function removeSession() {
    Reflect.deleteProperty(globalThis, "window")
    Reflect.deleteProperty(globalThis, "localStorage")
}

/** What the backend answers to the old demo's unsigned token. */
export function unauthorized(): AxiosError {
    const config = { headers: {} } as InternalAxiosRequestConfig
    return new AxiosError("Unauthorized", AxiosError.ERR_BAD_REQUEST, config, undefined, { status: 401, data: {}, headers: {}, statusText: "", config } as AxiosResponse)
}
