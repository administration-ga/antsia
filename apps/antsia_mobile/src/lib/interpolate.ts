import { frenchElide, isElidableWord } from "@antsia/social-domain/frenchElision"

/**
 * antsia#187 — the native app's ONE interpolation of a translated phrase: `{{name}}`, and the
 * French elision formats shared with the Web engine (`{{name, de}}` → « d’Awa » / « de Patrice »,
 * `{{name, de(capital: true)}}` at the start of a sentence). A missing value keeps its placeholder,
 * never an invented text; an unknown format name inserts the plain value.
 */
const PLACEHOLDER = /\{\{\s*(\w+)\s*(?:,\s*(\w+)\s*(\(\s*capital\s*:\s*true\s*\))?\s*)?\}\}/gu

export function interpolateNative(text: string, values: Readonly<Record<string, string | number | undefined>>): string {
  return text.replace(PLACEHOLDER, (placeholder: string, name: string, format: string | undefined, capital: string | undefined) => {
    if (!Object.hasOwn(values, name)) return placeholder
    const value = values[name]
    if (value === undefined) return placeholder
    return format !== undefined && isElidableWord(format) ? frenchElide(format, String(value), { capital: capital !== undefined }) : String(value)
  })
}
