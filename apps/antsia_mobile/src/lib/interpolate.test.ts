import { describe, expect, it } from "vitest"

import { interpolateNative } from "./interpolate"

describe("interpolateNative (antsia#187)", () => {
  it("inserts plain values and keeps a missing value's placeholder", () => {
    expect(interpolateNative("{{count}} réponses de {{min}} à {{max}}", { count: 3, min: 1, max: 9 })).toBe("3 réponses de 1 à 9")
    expect(interpolateNative("Bonjour {{name}}", {})).toBe("Bonjour {{name}}")
    expect(interpolateNative("Bonjour {{name}}", { name: undefined })).toBe("Bonjour {{name}}")
    expect(interpolateNative("{{toString}}", {})).toBe("{{toString}}")
  })

  it("elides the French word before a vowel, and capitalizes at the start of a sentence", () => {
    expect(interpolateNative("Voir le profil {{name, de}}", { name: "Awa NZIGOU" })).toBe("Voir le profil d’Awa NZIGOU")
    expect(interpolateNative("Voir le profil {{name, de}}", { name: "Patrice MBA" })).toBe("Voir le profil de Patrice MBA")
    expect(interpolateNative("{{name, de(capital: true)}}", { name: "Écoute Gabon" })).toBe("D’Écoute Gabon")
    expect(interpolateNative("Publier en tant {{name, que}}", { name: "Amicale" })).toBe("Publier en tant qu’Amicale")
    expect(interpolateNative("Voir le profil {{name, de}}", {})).toBe("Voir le profil {{name, de}}")
    expect(interpolateNative("{{name, inconnu}}", { name: "Awa" })).toBe("Awa")
  })
})
