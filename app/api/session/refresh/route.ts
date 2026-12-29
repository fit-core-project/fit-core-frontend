import { refreshSession } from "../_lib/bridge"

export function POST(request: Request): Promise<Response> {
    return refreshSession(request)
}
