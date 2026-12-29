import { exchangeSession } from "../_lib/bridge"

export function POST(request: Request): Promise<Response> {
    return exchangeSession(request)
}
