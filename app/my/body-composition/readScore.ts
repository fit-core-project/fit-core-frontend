import { validateExtraRange } from "./bodyCompositionValidation"

/** The grid drops size and position, so the printed box is kept to check that the digits form one number. */
interface Glyph {
    grid: Uint8Array
    left: number
    top: number
    width: number
    height: number
    looseInk: boolean
}

// A decimal point or comma can sit under a digit's arm and share its columns, so blank columns do not separate it.
// Erases the ink it visits.
function hasLooseInk(pixels: Uint8Array, stride: number, threshold: number, box: Omit<Glyph, "grid" | "looseInk">): boolean {
    const stack: number[] = []
    let shapes = 0
    for (let y = box.top; y < box.top + box.height; y++) {
        for (let x = box.left; x < box.left + box.width; x++) {
            const start = y * stride + x
            if (pixels[start] >= threshold) continue
            if (++shapes > 1) return true
            pixels[start] = 255
            stack.push(start)
            for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
                for (let dx = -1; dx <= 1; dx++) {
                    const column = at % stride + dx
                    if (column < 0 || column >= stride) continue
                    for (const next of [at + dx - stride, at + dx, at + dx + stride]) {
                        if (next < 0 || next >= pixels.length || pixels[next] >= threshold) continue
                        pixels[next] = 255
                        stack.push(next)
                    }
                }
            }
        }
    }
    return false
}

// Only isolated printed digits on light paper are supported. Nothing leaves the browser.
// Split at blank columns and normalize each glyph to the same small binary grid.
function glyphs(image: ImageData): Glyph[] {
    const { width, height, data } = image
    const pixels = new Uint8Array(width * height)
    let dark = 255
    let light = 0
    for (let i = 0; i < pixels.length; i++) {
        const j = i * 4
        const value = Math.round((data[j] + data[j + 1] * 2 + data[j + 2]) / 4)
        pixels[i] = value
        dark = Math.min(dark, value)
        light = Math.max(light, value)
    }
    if (light - dark < 60) return []
    const threshold = dark + (light - dark) * 0.52
    const result: Glyph[] = []
    let left = -1, top = height, bottom = 0
    for (let x = 0; x <= width; x++) {
        let ink = false
        for (let y = 0; x < width && y < height; y++) {
            if (pixels[y * width + x] >= threshold) continue
            ink = true
            top = Math.min(top, y)
            bottom = Math.max(bottom, y)
        }
        if (ink && left < 0) left = x
        if (ink || left < 0) continue
        const w = x - left, h = bottom - top + 1
        if (h < 12 || w < 2 || w > h || result.length >= 3) return []
        const grid = new Uint8Array(20 * 28)
        for (let row = 0; row < 28; row++) {
            const offset = (top + Math.floor((row + 0.5) * h / 28)) * width
            for (let col = 0; col < 20; col++) {
                grid[row * 20 + col] = Number(pixels[offset + left + Math.floor((col + 0.5) * w / 20)] < threshold)
            }
        }
        const box = { left, top, width: w, height: h }
        result.push({ ...box, grid, looseInk: hasLooseInk(pixels, width, threshold, box) })
        left = -1
        top = height
        bottom = 0
    }
    return result
}

function printSamples() {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 88
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) return []
    const samples: { digit: number; glyph: Glyph }[] = []
    for (const font of ["Arial", "sans-serif", "monospace", "serif"]) {
        for (const weight of [400, 700]) {
            ctx.font = weight + " 72px " + font
            for (let digit = 0; digit < 10; digit++) {
                ctx.fillStyle = "white"
                ctx.fillRect(0, 0, 88, 88)
                ctx.fillStyle = "black"
                ctx.fillText(String(digit), 8, 72)
                const [glyph] = glyphs(ctx.getImageData(0, 0, 88, 88))
                if (glyph) samples.push({ digit, glyph })
            }
        }
    }
    return samples
}

/** Neighbouring digits of one number share a size and a line, with no space between them. Slight tilt is allowed. */
function isOneNumber(found: Glyph[], digits: string): boolean {
    return found.slice(1).every((b, i) => {
        const a = found[i]
        const height = Math.max(a.height, b.height)
        const pitch = b.left + b.width / 2 - (a.left + a.width / 2)
        // Width also catches a space in condensed type. A pair of 1s is too narrow for that, so only height applies.
        const isPairOfOnes = digits[i] === "1" && digits[i + 1] === "1"
        return Math.min(a.height, b.height) >= height * 0.85 &&
            Math.abs(a.top - b.top) <= height * 0.15 &&
            Math.abs(a.top + a.height - b.top - b.height) <= height * 0.15 &&
            pitch <= height * 1.05 &&
            (isPairOfOnes || pitch <= Math.max(a.width, b.width) * 1.5)
    })
}

/** Stretching to the grid makes a round letter O look like a 0, so the original proportions must match too. */
function hasSimilarShape(a: Glyph, b: Glyph): boolean {
    const ratio = (a.width * b.height) / (a.height * b.width)
    return ratio <= 1.25 && ratio >= 1 / 1.25
}

export function readScore(image: ImageData): number | null {
    const found = glyphs(image)
    if (!found.length || found.some((glyph) => glyph.looseInk)) return null
    const samples = printSamples()
    let result = ""
    for (const glyph of found) {
        const { grid } = glyph
        const distances = Array<number>(10).fill(Infinity)
        const similar = new Set<number>()
        for (const sample of samples) {
            let difference = 0
            for (let i = 0; i < grid.length; i++) difference += grid[i] ^ sample.glyph.grid[i]
            const distance = difference / grid.length
            distances[sample.digit] = Math.min(distances[sample.digit], distance)
            if (distance <= 0.16 && hasSimilarShape(glyph, sample.glyph)) similar.add(sample.digit)
        }
        const [best, next] = [...distances].sort((a, b) => a - b)
        const digit = distances.indexOf(best)
        if (best > 0.16 || next - best < 0.04 || !similar.has(digit)) return null
        result += digit
    }
    if (!isOneNumber(found, result) || result.startsWith("0") || validateExtraRange("inBodyScore", Number(result))) return null
    return Number(result)
}
