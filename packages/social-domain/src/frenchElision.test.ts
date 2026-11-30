import { describe, expect, it } from "vitest"

import { ELIDABLE_WORDS, frenchElide, isElidableWord } from "./frenchElision"

/**
 * antsia#187 — un mot élidable (« de », « que »…) s'élide devant un nom inséré qui commence par un
 * son voyelle (recette DIASPORA.GA du 20/11/2026 : « Publier au nom de Amicale… »).
 */
describe("élision devant un nom inséré", () => {
  it("s'élide devant une voyelle, accentuée ou non, d'ici ou d'ailleurs, ou une ligature", () => {
    expect(frenchElide("de", "Amicale de Lyon")).toBe("d’Amicale de Lyon")
    expect(frenchElide("de", "Écoute Gabon")).toBe("d’Écoute Gabon")
    expect(frenchElide("de", "éclat")).toBe("d’éclat")
    expect(frenchElide("de", "Île-de-France Solidaire")).toBe("d’Île-de-France Solidaire")
    expect(frenchElide("de", "Œuvres du Sud")).toBe("d’Œuvres du Sud")
    expect(frenchElide("de", "Æsir")).toBe("d’Æsir")
    expect(frenchElide("de", "UNION DES GABONAIS")).toBe("d’UNION DES GABONAIS")
    expect(frenchElide("de", "Ángela RUIZ")).toBe("d’Ángela RUIZ")
  })

  it("« y » devant une consonne s'élide, « y » devant une voyelle est une consonne ; jamais devant « h » ni une consonne", () => {
    expect(frenchElide("de", "Yvette MBA")).toBe("d’Yvette MBA")
    expect(frenchElide("de", "Yannick NDONG")).toBe("de Yannick NDONG")
    expect(frenchElide("de", "Yaoundé Solidarité")).toBe("de Yaoundé Solidarité")
    expect(frenchElide("de", "Y")).toBe("de Y")
    expect(frenchElide("de", "Hôtel du Port")).toBe("de Hôtel du Port")
    expect(frenchElide("de", "Béatrice MOUSSAVOU")).toBe("de Béatrice MOUSSAVOU")
    expect(frenchElide("de", "@awa.demo")).toBe("de @awa.demo")
    expect(frenchElide("de", "3 Frères")).toBe("de 3 Frères")
    expect(frenchElide("de", "")).toBe("de ")
  })

  it("vaut pour chaque mot élidable, et prend la majuscule en début de phrase", () => {
    expect(frenchElide("que", "Awa")).toBe("qu’Awa")
    expect(frenchElide("que", "Patrice")).toBe("que Patrice")
    expect(frenchElide("jusque", "Owendo")).toBe("jusqu’Owendo")
    expect(frenchElide("la", "Amicale")).toBe("l’Amicale")
    expect(frenchElide("de", "Amina", { capital: true })).toBe("D’Amina")
    expect(frenchElide("de", "Patrice", { capital: true })).toBe("De Patrice")
    expect(frenchElide("que", "Ángela", { capital: true })).toBe("Qu’Ángela")
  })

  it("la liste des mots est fermée", () => {
    for (const word of ELIDABLE_WORDS) expect(isElidableWord(word), word).toBe(true)
    for (const value of ["du", "des", "toString", "", "De"]) expect(isElidableWord(value), value).toBe(false)
  })
})
