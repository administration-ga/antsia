// Dupliqué de socle/convex/modules/reseauPersonnel/domain.test.ts (l. 254-329) @ ad2e7fdc2 — adaptations : imports depuis ./richText (domaine scindé) ; cas inchangés ; SD-12 : cas du mot saisi, des bornes d'un préfixe et de la règle d'indexation, propres au moteur.
import { describe, expect, it } from "vitest"

import {
  extractHashtags,
  extractMentionHandles,
  HASHTAG_MAX_PER_POST,
  hashtagPrefixBounds,
  isTagIndexable,
  MENTION_MAX_PER_POST,
  normalizeHashtag,
  normalizeHashtagPrefix,
  splitBodyRich,
} from "./richText"

describe("hashtags", () => {
  it("extrait, met en minuscules, déduplique et plafonne", () => {
    expect(extractHashtags("Rien à signaler")).toEqual([])
    expect(extractHashtags("#Numérique et #numerique et #NUMÉRIQUE")).toEqual(["numérique", "numerique"])
    const many = Array.from({ length: 15 }, (_, i) => `#tag${i}`).join(" ")
    expect(extractHashtags(many)).toHaveLength(HASHTAG_MAX_PER_POST)
  })

  it("ignore ce qui n'est pas un hashtag", () => {
    // Un caractère seul n'est pas un tag ; un « # » de ponctuation non plus.
    expect(extractHashtags("#a # #ok")).toEqual(["ok"])
  })
})

describe("mentions", () => {
  it("cite une personne, jamais une adresse électronique", () => {
    expect(extractMentionHandles("Bonjour @a.ndong")).toEqual(["a.ndong"])
    // LA garde qui distingue une mention d'un e-mail.
    expect(extractMentionHandles("écrire à contact@exemple.ga")).toEqual([])
    expect(extractMentionHandles("(@nadia et ,@paul")).toEqual(["nadia", "paul"])
  })

  it("ne MORD pas sur un séparateur final", () => {
    // « @nadia. » cite `nadia` : le point final n'appartient à aucun handle.
    expect(extractMentionHandles("merci @nadia.")).toEqual(["nadia"])
    expect(extractMentionHandles("merci @nadia, et voilà")).toEqual(["nadia"])
  })

  it("déduplique et plafonne", () => {
    expect(extractMentionHandles("@nadia @Nadia @NADIA")).toEqual(["nadia"])
    const many = Array.from({ length: 15 }, (_, i) => `@user${i}x`).join(" ")
    expect(extractMentionHandles(many)).toHaveLength(MENTION_MAX_PER_POST)
  })
})

describe("découpage riche du corps", () => {
  it("rend des segments, jamais du balisage", () => {
    expect(splitBodyRich("Salut @nadia, voir #numerique !")).toEqual([
      { type: "text", value: "Salut " },
      { type: "mention", value: "nadia" },
      { type: "text", value: ", voir " },
      { type: "tag", value: "numerique" },
      { type: "text", value: " !" },
    ])
  })

  it("reconstruit le corps SANS rien perdre", () => {
    for (const body of [
      "",
      "texte simple",
      "#tag en tête",
      "fin par @nadia",
      "a#b n'est pas un tag, contact@exemple.ga non plus",
      "  espaces   multiples  ",
    ]) {
      const rebuilt = splitBodyRich(body)
        .map((segment) => (segment.type === "text" ? segment.value : segment.type === "tag" ? `#${segment.value}` : `@${segment.value}`))
        .join("")
      expect(rebuilt.toLowerCase()).toBe(body.toLowerCase())
    }
  })
})

describe("SD-12 — l'index des mots-dièse", () => {
  it("normalise un mot saisi comme l'extraction le range : « # » de tête, espaces, casse", () => {
    expect(normalizeHashtag("#Numérique")).toBe("numérique")
    expect(normalizeHashtag("  ##Libreville2026 ")).toBe("libreville2026")
    expect(normalizeHashtag("emploi_jeunes")).toBe("emploi_jeunes")
    // Une forme décomposée (accent séparé) se recompose : elle rencontre la forme rangée.
    expect(normalizeHashtag("numérique")).toBe("numérique")
    // Le mot saisi et le mot extrait d'un corps sont la même clé.
    expect(normalizeHashtag("#Été")).toBe(extractHashtags("Bonjour #Été")[0])
  })

  it("refuse ce qui n'est pas un mot-dièse : trop court, trop long, espace ou ponctuation", () => {
    for (const input of ["", "#", "a", "#a", "deux mots", "tiret-bas", "point.", "x".repeat(31)]) expect(normalizeHashtag(input), input).toBeNull()
    expect(normalizeHashtag("x".repeat(30))).toBe("x".repeat(30))
  })

  it("normalise un début de mot pour la suggestion, dès une lettre", () => {
    expect(normalizeHashtagPrefix("#Nu")).toBe("nu")
    expect(normalizeHashtagPrefix("é")).toBe("é")
    for (const input of ["", "#", "  ", "deux mots", "x".repeat(31)]) expect(normalizeHashtagPrefix(input), input).toBeNull()
  })

  it("borne un préfixe : tout mot qui commence par lui est dedans, rien d'autre", () => {
    const { lower, upper } = hashtagPrefixBounds("num")
    expect(lower).toBe("num")
    expect(upper).toBe("nun")
    const inside = (tag: string) => tag >= lower && tag < upper
    for (const tag of ["num", "numerique", "numérique", "num_2026", "num\u{20000}"]) expect(inside(tag), tag).toBe(true)
    for (const tag of ["nu", "nun", "nuna", "o"]) expect(inside(tag), tag).toBe(false)
  })

  it("borne un préfixe accentué et un préfixe hors du plan de base", () => {
    const accented = hashtagPrefixBounds("numé")
    expect(accented.upper).toBe("numê")
    expect("numérique" >= accented.lower && "numérique" < accented.upper).toBe(true)
    expect("numerique" >= accented.lower && "numerique" < accented.upper).toBe(false)
    const astral = hashtagPrefixBounds("a\u{20000}")
    expect(astral.upper).toBe("a\u{20001}")
    expect("a\u{20000}b" >= astral.lower && "a\u{20000}b" < astral.upper).toBe(true)
    // Comparaison par octets UTF-8 aussi : l'ordre des points de code est préservé.
    const bytes = (value: string) => [...new TextEncoder().encode(value)]
    const before = (left: string, right: string) => {
      const [a, b] = [bytes(left), bytes(right)]
      for (let index = 0; index < Math.min(a.length, b.length); index++) if (a[index] !== b[index]) return (a[index] ?? 0) < (b[index] ?? 0)
      return a.length < b.length
    }
    expect(before("a\u{20000}b", astral.upper)).toBe(true)
    expect(before("numérique", accented.upper)).toBe(true)
    // Un préfixe vide n'ouvre aucune plage.
    expect(hashtagPrefixBounds("")).toEqual({ lower: "", upper: "" })
  })

  it("n'indexe que les publications publiées d'audience publique", () => {
    expect(isTagIndexable({ status: "published", audience: "public" })).toBe(true)
    for (const audience of ["connections", "group", "followers"] as const) expect(isTagIndexable({ status: "published", audience }), audience).toBe(false)
    expect(isTagIndexable({ status: "removed", audience: "public" })).toBe(false)
  })
})
