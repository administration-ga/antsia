// Dupliqué de socle/convex/modules/reseauPersonnel/messagerie/counterpart.test.ts @ ad2e7fdc2 — adaptations : le nom choisi de la PERSONNE remplace l'état civil du compte ; libellé inconnu neutre (`null`). ; IM-09 : badges du profil publié portés tels quels, jamais sans profil publié.
import { describe, expect, it } from "vitest"

import { counterpartLabel, type PublishedProfileInput } from "./counterpart"

const PUBLIE: PublishedProfileInput = { displayName: "Nom publié", handle: "n.publie", headline: "Agente", avatarUrl: "https://exemple.test/a.png", hasPublishedProfile: true }
const NEUTRE: PublishedProfileInput = { displayName: null, handle: null, headline: null, avatarUrl: null, hasPublishedProfile: false }

describe("counterpartLabel", () => {
  it("le profil PUBLIÉ gagne toujours, même quand la personne a un autre nom", () => {
    expect(counterpartLabel(PUBLIE, { displayName: "Autre nom" })).toEqual({ ...PUBLIE, source: "published", hasPublishedProfile: undefined, badges: [] } as never)
  })

  it("nomme par le nom CHOISI quand rien n'est publié — un fil doit dire à qui l'on parle", () => {
    expect(counterpartLabel(NEUTRE, { displayName: "  Jean D.  " })).toEqual({ displayName: "Jean D.", handle: null, headline: null, avatarUrl: null, source: "account", badges: [] })
  })

  it("rend un libellé neutre quand rien ne donne de nom, et n'expose jamais d'e-mail", () => {
    expect(counterpartLabel(NEUTRE, null)).toEqual({ displayName: null, handle: null, headline: null, avatarUrl: null, source: "unknown", badges: [] })
    expect(counterpartLabel(null, { displayName: "   " }).source).toBe("unknown")
    const serialized = JSON.stringify([counterpartLabel(PUBLIE, null), counterpartLabel(NEUTRE, { displayName: "X" }), counterpartLabel(null, null)])
    expect(serialized).not.toContain("@")
    expect(serialized).not.toContain("email")
  })

  it("IM-09 : porte les badges CALCULÉS du profil publié, copiés, et aucun sans profil publié", () => {
    const badges = ["verified", "public_agent"] as const
    const label = counterpartLabel({ ...PUBLIE, badges }, null)
    expect(label.badges).toEqual(["verified", "public_agent"])
    // Une copie : le DTO ne partage pas la liste du mini-profil mémoïsé.
    expect(label.badges).not.toBe(badges)
    // Un profil retiré garde ses liens d'identité, mais rien n'est projeté hors du profil publié.
    expect(counterpartLabel({ ...NEUTRE, badges: ["verified"] }, { displayName: "Jean" }).badges).toEqual([])
    expect(counterpartLabel({ ...PUBLIE, displayName: null, badges: ["official"] }, null)).toMatchObject({ source: "unknown", badges: [] })
  })

  it("IM-09 : le DTO est en liste blanche — six champs, aucun autre", () => {
    for (const label of [counterpartLabel({ ...PUBLIE, badges: ["verified"] }, null), counterpartLabel(NEUTRE, { displayName: "X" }), counterpartLabel(null, null)]) {
      expect(Object.keys(label).sort()).toEqual(["avatarUrl", "badges", "displayName", "handle", "headline", "source"])
    }
  })
})
