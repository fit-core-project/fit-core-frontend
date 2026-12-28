import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readScore } from "@/app/my/body-composition/readScore"

// 10x14 print digits with two-cell strokes. The same shapes back the stubbed canvas font and the scanned page,
// so every shape matches its sample and only the layout decides whether a reading is safe.
const FONT = [
    "..######../.########./##......##/##......##/##......##/##......##/##......##/##......##/##......##/##......##/##......##/##......##/.########./..######..",
    "...##/..###/.####/##.##/#..##/...##/...##/...##/...##/...##/...##/...##/...##/...##",
    "..######../.########./##......##/##......##/........##/.......##./......##../.....##.../....##..../...##...../..##....../.##......./##########/##########",
    "..######../.########./##......##/##......##/........##/.......##./....####../....####../.......##./........##/##......##/##......##/.########./..######..",
    "......##../.....###../....####../...##.##../..##..##../.##...##../##....##../##....##../##########/##########/......##../......##../......##../......##..",
    ".#########/.#########/.##......./.##......./##......../########../#########./##......##/........##/........##/##......##/##......##/.########./..######..",
    "..######../.########./##......##/##......../##......../##.####.../########../###....##./##......##/##......##/##......##/##......##/.########./..######..",
    "##########/##########/........##/.......##./.......##./......##../......##../.....##.../.....##.../....##..../....##..../...##...../...##...../...##.....",
    "..######../.########./##......##/##......##/##......##/.##....##./..######../..######../.##....##./##......##/##......##/##......##/.########./..######..",
    "..######../.########./##......##/##......##/##......##/##......##/.##....###/..########/...####.##/........##/........##/##......##/.########./..######..",
].map((rows) => rows.split("/"))

const CELL = 4
const HEIGHT = 14 * CELL
const ADVANCE = 11 * CELL
const TOP = 30

function sheet(width: number, height: number) {
    const image = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) } as ImageData
    const fill = (x: number, y: number, w: number, h: number, value = 0) => {
        for (let row = y; row < y + h; row++) {
            for (let col = x; col < x + w; col++) image.data.fill(value, (row * width + col) * 4, (row * width + col) * 4 + 3)
        }
    }
    /** Draws a digit in a w x h box, so a shape can be printed smaller or wider than the rest. */
    const digit = (value: number, x: number, y: number, w = FONT[value][0].length * CELL, h = HEIGHT) => {
        const rows = FONT[value]
        for (let row = 0; row < h; row++) {
            for (let col = 0; col < w; col++) {
                if (rows[Math.floor(row * 14 / h)][Math.floor(col * rows[0].length / w)] === "#") fill(x + col, y + row, 1, 1)
            }
        }
    }
    return { image, fill, digit }
}

/** A score printed on one line with tabular digit spacing. */
function printed(text: string, advance = ADVANCE, tilt = 0) {
    const page = sheet(260, 130)
    ;[...text].forEach((char, i) => {
        const inset = (10 - FONT[Number(char)][0].length) * CELL / 2
        page.digit(Number(char), 20 + i * advance + inset, TOP + i * tilt)
    })
    return page
}

beforeEach(() => {
    vi.stubGlobal("document", {
        createElement: () => {
            const page = sheet(88, 88)
            return {
                getContext: () => ({
                    fillRect: () => page.fill(0, 0, 88, 88, 255),
                    fillText: (text: string, x: number, baseline: number) => page.digit(Number(text), x, baseline - HEIGHT),
                    getImageData: () => page.image,
                }),
            }
        },
    })
})

afterEach(() => vi.unstubAllGlobals())

describe("readScore: clear scores", () => {
    it.each([1, 7, 10, 17, 71, 84, 96, 100, 111, 117, 123, 145, 169, 178, 200])("still reads %d", (score) => {
        expect(readScore(printed(String(score)).image)).toBe(score)
    })

    it("still reads a slightly tilted line", () => {
        expect(readScore(printed("184", ADVANCE, 4).image)).toBe(184)
    })

    it("still reads a slightly wider typeface", () => {
        const page = sheet(260, 130)
        page.digit(8, 20, TOP, 46)
        page.digit(4, 72, TOP, 46)
        expect(readScore(page.image)).toBe(84)
    })

    it("still reads a condensed typeface", () => {
        const page = sheet(260, 130)
        page.digit(8, 20, TOP, 33)
        page.digit(4, 56, TOP, 33)
        expect(readScore(page.image)).toBe(84)
    })

    it.each([84, 111, 118])("still reads %d with wide monospace spacing", (score) => {
        expect(readScore(printed(String(score), 54).image)).toBe(score)
    })

    it.each(["0", "084", "201", "999", "1234"])("rejects %s", (text) => {
        expect(readScore(printed(text).image)).toBeNull()
    })
})

describe("readScore: ambiguous print is never turned into a score", () => {
    it.each([
        ["superscript", 0],
        ["subscript", HEIGHT / 2],
    ])("does not join a half-size %s to the score", (_, drop) => {
        const page = sheet(260, 130)
        page.digit(8, 20, TOP)
        page.digit(4, 64, TOP + drop, 20, HEIGHT / 2)
        expect(readScore(page.image)).toBeNull()
    })

    it("does not join digits from two different rows", () => {
        const page = sheet(260, 130)
        page.digit(8, 20, TOP - 14)
        page.digit(4, 64, TOP + 14)
        expect(readScore(page.image)).toBeNull()
    })

    it("does not join a smaller digit centred on the same line", () => {
        const page = sheet(260, 130)
        page.digit(8, 20, TOP)
        page.digit(4, 64, TOP + 8, 28, 40)
        expect(readScore(page.image)).toBeNull()
    })

    it.each([
        ["84", "one space", ADVANCE + 22],
        ["11", "one space", ADVANCE + 22],
        ["84", "a table column gap", ADVANCE * 3],
    ])("does not join the digits of %s separated by %s", (text, _, advance) => {
        expect(readScore(printed(text, advance).image)).toBeNull()
    })

    it.each([54, 58])("does not join condensed digits separated by one space (%dpx apart)", (advance) => {
        const page = sheet(260, 130)
        page.digit(8, 20, TOP, 33)
        page.digit(4, 20 + advance, TOP, 33)
        expect(readScore(page.image)).toBeNull()
    })

    it("does not read a wide ring or letter O as zero", () => {
        const page = printed("1")
        page.digit(0, 64, TOP, 54)
        expect(readScore(page.image)).toBeNull()
    })

    it.each([
        ["point", 0],
        ["comma", 8],
    ])("does not drop a decimal %s tucked under a digit", (_, tail) => {
        const page = printed("75")
        page.fill(20 + 7 * CELL, TOP + 12 * CELL, 2 * CELL, 2 * CELL)
        page.fill(20 + 7 * CELL, TOP + HEIGHT, CELL, tail)
        expect(readScore(page.image)).toBeNull()
    })
})
