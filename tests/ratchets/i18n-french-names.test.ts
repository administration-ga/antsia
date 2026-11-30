/**
 * i18n-french-names (antsia#187) — CE QU'IL INTERDIT dans les phrases du moteur et de ses
 * applications (surfaces, antsia.ga, console, application native) :
 *
 *  · un mot élidable écrit tel quel devant un nom inséré (« Profil de {{name}} », « en tant que
 *    {{name}} ») : il passe par son format, qui élide devant une voyelle (« Profil {{name, de}} »
 *    → « Profil d’Awa ») ;
 *  · un format d'élision dans une phrase anglaise ;
 *  · une apostrophe droite dans une phrase qui emploie un format (le format écrit « ’ ») ;
 *  · un nom de rôle ACCORDÉ attribué à une personne dont on ignore le genre (« {{nom}} est
 *    maintenant administrateur », « vous êtes éditeur ») : un verbe ou une tournure neutre
 *    (« {{nom}} administre maintenant le groupe »). Les noms de rôle restent des étiquettes.
 *
 * Repris des cliquets de DIASPORA.GA (`packages/diaspora-ga-features/src/i18n/locales.test.ts`,
 * diaspora.ga#94). COMMENT IL LIT : chaque fichier de textes des applications et des paquets
 * (`i18n/locales/<langue>/*.json`, et les fichiers `*.fr.json` / `*.en.json` de l'application
 * native), aplati clé par clé.
 */
import { ELIDABLE_WORDS } from "@antsia/social-domain/frenchElision"
import { describe, expect, it } from "vitest"

import { flattenMessages } from "./lib/detectors"
import { listFiles, readRepoFile } from "./lib/source-files"

type Phrase = { file: string; key: string; text: string }

/**
 * La langue d'un fichier de textes, ou `null` : `…/i18n/locales/fr/x.json`, `…/i18n/x.fr.json`,
 * `…/i18n/fr.json`, et les surcharges des phrases du moteur par une application
 * (`…/i18n/overrides/fr.json`, `…/i18n/overrides/u03-fr.json`).
 */
function localeOf(file: string): "fr" | "en" | null {
  const match = /\/i18n\/(?:locales\/(fr|en)\/[^/]+|(?:[^/]+\.)?(fr|en)|overrides\/(?:[^/]+-)?(fr|en))\.json$/u.exec(file)
  const locale = match?.[1] ?? match?.[2] ?? match?.[3]
  return locale === "fr" || locale === "en" ? locale : null
}

function phrases(locale: "fr" | "en"): Phrase[] {
  return listFiles(["apps", "packages"], [".json"])
    .filter((file) => file.includes("/i18n/") && localeOf(file) === locale)
    .flatMap((file) => flattenMessages(JSON.parse(readRepoFile(file)) as unknown).map(({ key, text }) => ({ file, key, text })))
}

/** Les variables qui portent le nom d'une personne, d'une page, d'un groupe ou d'un objet nommé. */
const NAME_VARIABLES = "name|nom|page|pageName|author|sender|host|title|actor|displayName"

/** Un mot élidable écrit tel quel devant un nom inséré : il doit passer par son format. */
const UNELIDED = new RegExp(`(?<!\\p{L})(?:${ELIDABLE_WORDS.join("|")}) \\{\\{\\s*(?:${NAME_VARIABLES})\\s*\\}\\}`, "iu")

/** Une variable qui emploie un format d'élision (`{{name, de}}`, `{{name, de(capital: true)}}`). */
const ELISION_FORMAT = new RegExp(`\\{\\{\\s*\\w+\\s*,\\s*(?:${ELIDABLE_WORDS.join("|")})(?:\\(|\\s*\\}\\})`, "u")

/** Une alternative de mots entiers (les lettres accentuées comprises, que `\\b` ignore). */
const word = (alternatives: string) => `(?<!\\p{L})(?:${alternatives})(?!\\p{L})`

/** Les noms de rôle accordés, dans les deux genres (les noms épicènes — membre, signataire, responsable — n'ont pas d'accord). */
const ROLE_NOUNS = "administrat(?:eur|rice)s?|édit(?:eur|rice)s?|modérat(?:eur|rice)s?|animat(?:eur|rice)s?|aut(?:eur|eure|rice)s?|rédact(?:eur|rice)s?|adhérente?s?|parrains?|marraines?"

/** Les verbes attributifs : être, devenir, rester, demeurer, passer, voilà. */
const ATTRIBUTIVE_VERBS = "êtes|est|es|suis|sera|serez|seras|serait|seriez|était|étiez|devient|devenez|deviens|deviendra|deviendrez|deviendrait|reste|restez|restes|restera|resterez|demeure|demeurez|passe|passez|voilà"

/** Entre le verbe et le rôle : négation, adverbes, participe de nomination. */
const BETWEEN = "(?:\\s+(?:pas|plus|désormais|maintenant|aussi|toujours|déjà|encore|bien|ici|seule?))*(?:\\s+(?:nommée?|désignée?|promue?|choisie?))?"

/** Avant le rôle : un adjectif de rang, et « propriétaire ou » (« êtes propriétaire ou modérateur »). */
const BEFORE_ROLE = `(?:(?:seule?|dernière?|dernier|nouvel|nouvelle|nouveau|premier|première)\\s+)?(?:\\p{L}+\\s+ou\\s+)?${word(ROLE_NOUNS)}`

const NEGATION_AND_CLITIC = "(?:(?:ne\\s+|n['’]))?(?:(?:en|y)\\s+)?"

const GENDERED_ATTRIBUTES = [
  // « vous êtes éditeur », « {{name}} est nommé administrateur », « vous en êtes l'administrateur »
  new RegExp(`${word("vous|la personne|cette personne|\\{\\{\\s*\\w+(?:\\s*,[^}]*)?\\s*\\}\\}")}\\s+${NEGATION_AND_CLITIC}${word(ATTRIBUTIVE_VERBS)}${BETWEEN}\\s+(?:(?:le|la|les|un|une|des)\\s+|l['’])?${BEFORE_ROLE}`, "iu"),
  // « il devient administrateur » ; l'article indéfini reste à l'impersonnel (« il reste un administrateur »)
  new RegExp(`${word("il|elle")}\\s+${NEGATION_AND_CLITIC}${word(ATTRIBUTIVE_VERBS)}${BETWEEN}\\s+(?:(?:le|la)\\s+|l['’])?${BEFORE_ROLE}`, "iu"),
  // l'apposition : « Administrateur de la page, vous… »
  new RegExp(`^(?:${ROLE_NOUNS})(?!\\p{L})[^.]{0,40}, vous(?!\\p{L})`, "iu"),
  // « vous » complément d'un participe accordé : « les responsables vous ont exclu »
  new RegExp(`${word("vous")}\\s+(?:a|ont)\\s+${word("exclue?|nommée?|invitée?|désignée?")}`, "iu"),
]
const isGenderedAttribute = (text: string) => GENDERED_ATTRIBUTES.some((pattern) => pattern.test(text))

const label = ({ file, key }: Phrase) => `${file} : ${key}`

describe("i18n-french-names — élision devant un nom et rôles sans genre supposé", () => {
  const fr = phrases("fr")
  const en = phrases("en")

  it("lit les textes du moteur et de ses applications, dans les deux langues", () => {
    // Les surcharges d'antsia.ga comprises : elles réécrivent des phrases du moteur (recette de la vérification du 30/11).
    expect(fr.some(({ file }) => file.includes("/i18n/overrides/"))).toBe(true)
    expect(localeOf("apps/x/src/i18n/overrides/u03-fr.json")).toBe("fr")
    expect(localeOf("apps/x/src/i18n/overrides/en.json")).toBe("en")
    expect(localeOf("apps/x/src/i18n/resources.json")).toBeNull()
    expect(fr.length).toBeGreaterThan(1000)
    expect(en.length).toBeGreaterThan(1000)
    expect(new Set(fr.map((phrase) => phrase.file.split("/")[1])).size).toBeGreaterThan(3)
  })

  it("français : un mot élidable passe par son format devant un nom inséré", () => {
    expect(fr.filter(({ text }) => UNELIDED.test(text)).map(label)).toEqual([])
    for (const sample of ["Profil de {{name}}", "Publier en tant que {{name}}", "Conférence de {{host}} : {{title}}", "Jusque {{page}}"]) expect(UNELIDED.test(sample), sample).toBe(true)
    for (const sample of ["Profil {{name, de}}", "Publier en tant {{name, que}}", "le {{date}}", "de {{min}} à {{max}}", "Message {{sender, de}} : {{body}}"]) expect(UNELIDED.test(sample), sample).toBe(false)
  })

  it("les formats d'élision n'existent qu'en français, et y vont avec l'apostrophe typographique", () => {
    expect(en.filter(({ text }) => ELISION_FORMAT.test(text)).map(label)).toEqual([])
    expect(fr.filter(({ text }) => ELISION_FORMAT.test(text) && text.includes("'")).map(label)).toEqual([])
    expect(ELISION_FORMAT.test("l’équipe {{name, de(capital: true)}}")).toBe(true)
    expect(fr.some(({ text }) => ELISION_FORMAT.test(text))).toBe(true)
  })

  it("français : un rôle ne s'accorde jamais à une personne dont on ignore le genre", () => {
    expect(fr.filter(({ text }) => isGenderedAttribute(text)).map(label)).toEqual([])
    for (const sample of [
      "{{nom}} est maintenant administrateur.",
      "{{name}} est nommé administrateur.",
      "Vous êtes éditeur de cette page.",
      "Vous voilà administrateur.",
      "Vous êtes le dernier administrateur.",
      "Il devient administrateur immédiatement.",
      "Administrateur de la page, vous traitez les demandes.",
      "Les responsables vous ont exclu de cette association.",
    ]) expect(isGenderedAttribute(sample), sample).toBe(true)
    for (const sample of [
      "{{nom}} administre maintenant le groupe.",
      "Le rôle reste modérateur.",
      "Seul un administrateur peut demander la vérification.",
      "S’il reste un administrateur, la page continue.",
      "Administrateur",
    ]) expect(isGenderedAttribute(sample), sample).toBe(false)
  })
})
