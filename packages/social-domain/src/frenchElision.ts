/**
 * antsia#187 — l'ÉLISION d'un mot devant un nom inséré dans une phrase française : « au nom
 * d’Amicale de Lyon », « Publier en tant qu’Awa », mais « au nom de Saveurs de Lille » et « de
 * Hôtel du Port ». Règle PURE, sans dépendance : les surfaces l'inscrivent comme formats i18next
 * (`@antsia/social-features/i18n/french-elision`), l'application native l'applique dans sa propre
 * traduction.
 *
 * Reprise de l'application DIASPORA.GA (`packages/diaspora-ga-features/src/i18n/french-elision.ts`,
 * diaspora.ga#94), remontée dans le moteur pour toutes ses surfaces : un format par mot élidable,
 * posé sur la variable du nom, bâtit le fragment entier, mot compris (« Profil {{name, de}} ») ; en
 * début de phrase, « {{name, de(capital: true)}} » rend « De … » ou « D’… ». L'anglais n'emploie
 * jamais ces formats.
 *
 * Règle retenue : le mot s'élide devant une voyelle, accentuée ou non (« Ángela », « Œuvres »),
 * ligatures comprises ; devant « y » suivi d'une consonne (« Yvette »), jamais devant « y » suivi
 * d'une voyelle, qui sonne en consonne (« Yannick », « Yaoundé ») ; jamais devant « h » (muet ou
 * aspiré, on ne le devine pas d'un nom propre). Apostrophe typographique « ’ ».
 */

/** Les mots qui s'élident devant une voyelle ; chacun est le nom de son format (`{{name, que}}`). */
export const ELIDABLE_WORDS = ["de", "que", "jusque", "lorsque", "puisque", "le", "la", "ne", "je", "me", "te", "se"] as const

export type ElidableWord = (typeof ELIDABLE_WORDS)[number]

/** Un nom de format est-il un mot élidable ? Liste fermée, comparée telle quelle. */
export function isElidableWord(value: string): value is ElidableWord {
  return (ELIDABLE_WORDS as readonly string[]).includes(value)
}

/** Voyelles sans leurs accents (le nom est décomposé avant le test), et les ligatures. */
const VOWEL = /[aeiouæœ]/u

/** La première lettre décomposée, sans ses signes diacritiques, en minuscule (« Á » → « a »). */
function baseLetter(character: string | undefined): string {
  return (character ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

/** Le nom commence-t-il par un son voyelle devant lequel le mot s'élide ? */
function elidesBefore(name: string): boolean {
  const [first, second] = Array.from(name)
  const initial = baseLetter(first)
  if (VOWEL.test(initial)) return true
  // « y » suivi d'une consonne se lit en voyelle (« Yvette ») ; suivi d'une voyelle, en consonne (« Yannick »).
  if (initial === "y") {
    const next = baseLetter(second)
    return /\p{L}/u.test(next) && !VOWEL.test(next) && next !== "y"
  }
  return false
}

/** Le fragment « mot nom » ou « m’nom » ; `capital` pour un début de phrase (« De », « Qu’ »). */
export function frenchElide(word: ElidableWord, name: string, options: { readonly capital?: boolean } = {}): string {
  const fragment = elidesBefore(name) ? `${word.slice(0, -1)}’${name}` : `${word} ${name}`
  return options.capital === true ? `${fragment.charAt(0).toUpperCase()}${fragment.slice(1)}` : fragment
}
