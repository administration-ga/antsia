import { createInstance } from "i18next"
import { describe, expect, it } from "vitest"

import { registerFrenchFormats } from "./french-elision"
import { createAppI18n } from "./index"

/**
 * antsia#187 — l'instance du moteur élide « de », « que »… devant un nom inséré (recette
 * DIASPORA.GA du 20/11/2026 : « au nom de Amicale… ») : les phrases françaises passent par leurs
 * formats, l'anglais n'en sait rien.
 */
const appResources = { fr: {}, en: {} }

describe("formats d'élision de l'instance du moteur", () => {
  it("les phrases françaises élident devant une voyelle, jamais devant une consonne ni « h »", () => {
    const fr = createAppI18n({ locale: "fr", appResources, defaultNS: "reseau" }).getFixedT("fr")
    expect(fr("reseau:feedSuggestion.profileOf", { name: "Awa NZIGOU" })).toBe("Profil d’Awa NZIGOU")
    expect(fr("reseau:feedSuggestion.profileOf", { name: "Patrice MBA" })).toBe("Profil de Patrice MBA")
    expect(fr("reseau:feedSuggestion.profileOf", { name: "Hôtel du Port" })).toBe("Profil de Hôtel du Port")
    expect(fr("reseau:postComposerTarget.heading.page", { name: "Amicale des Gabonais de Lyon" })).toBe("Publier en tant qu’Amicale des Gabonais de Lyon")
    expect(fr("iappel:incomingCallBanner.label", { name: "Écoute Gabon" })).toBe("Appel entrant d’Écoute Gabon")
  })

  it("l'anglais garde ses phrases ; un rôle se dit par un verbe, jamais par un titre accordé", () => {
    const i18n = createAppI18n({ locale: "en", appResources, defaultNS: "reseau" })
    expect(i18n.getFixedT("en")("reseau:feedSuggestion.profileOf", { name: "Awa NZIGOU" })).toBe("Profile of Awa NZIGOU")
    expect(i18n.getFixedT("fr")("messagerie:messagerieGroupeInfos.promoted", { nom: "Awa NZIGOU" })).toBe("Awa NZIGOU administre maintenant le groupe.")
  })

  it("une instance sans formateur est une erreur de montage dite tout haut", () => {
    const bare = createInstance()
    expect(() => registerFrenchFormats(bare)).toThrow(/formateur/u)
  })
})
