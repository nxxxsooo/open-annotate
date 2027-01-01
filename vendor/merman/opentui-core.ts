// The `@opentui/core` values the vendored renderer uses, without OpenTUI's native runtime.
// Border characters and the style types follow OpenTUI (MIT, https://github.com/anomalyco/opentui).

export class RGBA {
  constructor(
    readonly r: number,
    readonly g: number,
    readonly b: number,
    readonly a: number,
  ) {}

  static fromValues(r: number, g: number, b: number, a = 1): RGBA {
    return new RGBA(r, g, b, a)
  }

  static fromInts(r: number, g: number, b: number, a = 255): RGBA {
    return new RGBA(r / 255, g / 255, b / 255, a / 255)
  }

  toInts(): [number, number, number, number] {
    return [this.r, this.g, this.b, this.a].map((value) => Math.round(value * 255)) as [number, number, number, number]
  }

  equals(other?: RGBA): boolean {
    return !!other && this.r === other.r && this.g === other.g && this.b === other.b && this.a === other.a
  }
}

export type ColorInput = RGBA | string

export interface TextChunk {
  __isChunk: true
  text: string
  fg?: RGBA
  bg?: RGBA
  attributes?: number
}

export class StyledText {
  constructor(readonly chunks: TextChunk[]) {}
}

export const TextAttributes = { NONE: 0, BOLD: 1, DIM: 2, ITALIC: 4, UNDERLINE: 8 }

export interface BorderCharacters {
  topLeft: string
  topRight: string
  bottomLeft: string
  bottomRight: string
  horizontal: string
  vertical: string
  topT: string
  bottomT: string
  leftT: string
  rightT: string
  cross: string
}

export type BorderStyle = "single" | "double" | "rounded" | "heavy"

const border = (chars: string): BorderCharacters => {
  const [topLeft, topRight, bottomLeft, bottomRight, horizontal, vertical, topT, bottomT, leftT, rightT, cross] = [
    ...chars,
  ] as string[]
  return { topLeft, topRight, bottomLeft, bottomRight, horizontal, vertical, topT, bottomT, leftT, rightT, cross } as BorderCharacters
}

export const BorderChars: Record<BorderStyle, BorderCharacters> = {
  single: border("┌┐└┘─│┬┴├┤┼"),
  double: border("╔╗╚╝═║╦╩╠╣╬"),
  rounded: border("╭╮╰╯─│┬┴├┤┼"),
  heavy: border("┏┓┗┛━┃┳┻┣┫╋"),
}
