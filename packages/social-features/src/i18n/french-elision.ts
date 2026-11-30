/**
 * antsia#187 — les formats d'ÉLISION des phrases françaises du moteur : un format i18next par mot
 * élidable (`{{name, de}}`, `{{name, que}}`, `{{name, de(capital: true)}}`), bâti sur la règle pure
 * du domaine (`@antsia/social-domain/frenchElision`). Inscrits sur CHAQUE instance du moteur
 * (`createAppI18n`) : les surfaces, antsia.ga, sa console et toute application qui s'en sert
 * (DIASPORA.GA, qui les avait introduits, diaspora.ga#94) les reçoivent.
 *
 * Les formats ne regardent pas la langue : ils ne sont écrits que dans les phrases françaises
 * (cliquet `i18n-french-names`). Une instance sans formateur est une erreur de montage, dite tout
 * haut : sans format, « Profil {{name, de}} » rendrait « Profil Amicale » sans que personne le voie.
 */
import { ELIDABLE_WORDS, frenchElide } from "@antsia/social-domain/frenchElision"
import type { i18n as I18nInstance } from "i18next"

/** Les options d'un format telles qu'i18next les passe : `capital: true` écrit dans la phrase arrive en booléen. */
interface ElisionFormatOptions {
  readonly capital?: unknown
}

/** Inscrit un format par mot élidable dans une instance i18next initialisée ; rend l'instance. */
export function registerFrenchFormats(instance: I18nInstance): I18nInstance {
  const formatter = instance.services.formatter
  if (!formatter) throw new Error("i18n : l'instance n'a pas de formateur, les formats d'élision ne peuvent pas s'inscrire.")
  for (const word of ELIDABLE_WORDS) {
    formatter.add(word, (value: unknown, _lng: string | undefined, options: ElisionFormatOptions | undefined) =>
      frenchElide(word, String(value), { capital: options?.capital === true }),
    )
  }
  return instance
}
