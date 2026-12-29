import { logoutSession } from "../_lib/bridge"

export function POST(request: Request): Promise<Response> {
    return logoutSession(request)
}
