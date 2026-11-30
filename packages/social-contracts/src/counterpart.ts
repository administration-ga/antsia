// Dupliqué de socle/convex/modules/reseauPersonnel/messagerie/counterpart.ts @ ad2e7fdc2 — adaptations : compte → PERSONNE (le nom CHOISI par la personne, porté par `persons`, quand son profil n'est pas ou plus publié) ; aucun état civil, aucun e-mail (D21) ; libellé inconnu NEUTRE (`displayName: null`, l'écran traduit) au lieu de « Agent ». ; IM-09 : les BADGES de confiance du profil publié (calculés à la lecture par le mini-profil, jamais stockés), vides pour un nom choisi ou neutre.
import type { Badge } from "@antsia/social-domain/badges"

/**
 * Comment NOMMER la personne à qui l'on parle.
 *
 * L'opt-in protège la TROUVABILITÉ, pas la CONVERSATION : un fil n'existe que
 * parce que quelqu'un a écrit à quelqu'un ; masquer le nom de qui m'écrit ne
 * protège personne et rend le canal inutilisable. Trois bornes :
 *  1. l'e-mail n'apparaît sur AUCUN chemin — aucune branche ne le lit ;
 *  2. le SÉLECTEUR de destinataire, lui, est un annuaire (profils publiés
 *     seulement) : l'exception ne vaut que pour un fil DÉJÀ ouvert ;
 *  3. `source` dit d'où vient le nom, pour que l'écran le signale.
 *
 * IM-09 : la CONFIANCE suit le nom. Les badges (Officiel, Vérifié, Agent
 * public, Communauté) sont ceux que le profil PUBLIÉ montre déjà, recalculés à
 * chaque lecture par le serveur (`publishedMiniProfile`) : jamais stockés,
 * jamais déclarés. Un nom choisi ou neutre n'en porte aucun — rien n'est
 * projeté qui ne soit déjà visible sur le profil.
 */
export type CounterpartSource = "published" | "account" | "unknown"

export interface CounterpartLabel {
  /** `null` : rien à nommer — l'écran affiche le libellé neutre traduit. */
  displayName: string | null
  handle: string | null
  headline: string | null
  avatarUrl: string | null
  source: CounterpartSource
  /** IM-09 : les badges du profil PUBLIÉ, calculés à la lecture ; `[]` sans profil publié. */
  badges: Badge[]
}

/** Le profil PUBLIÉ, tel que le moteur le projette. */
export interface PublishedProfileInput {
  displayName: string | null
  handle: string | null
  headline: string | null
  avatarUrl: string | null
  hasPublishedProfile: boolean
  /** Les badges calculés par le serveur pour ce profil publié (absents : aucun). */
  badges?: readonly Badge[]
}

/** Ce que la personne a CHOISI comme nom, profil publié ou non. ⚠️ Aucun e-mail n'y entre. */
export interface PersonNameInput {
  displayName?: string | null
}

/** Le nom du correspondant : le profil publié gagne TOUJOURS ; sinon le nom choisi ; sinon neutre. */
export function counterpartLabel(published: PublishedProfileInput | null, person: PersonNameInput | null): CounterpartLabel {
  if (published !== null && published.hasPublishedProfile && published.displayName) {
    return { displayName: published.displayName, handle: published.handle, headline: published.headline, avatarUrl: published.avatarUrl, source: "published", badges: [...(published.badges ?? [])] }
  }
  const chosen = person?.displayName?.trim()
  if (chosen) return { displayName: chosen, handle: null, headline: null, avatarUrl: null, source: "account", badges: [] }
  return { displayName: null, handle: null, headline: null, avatarUrl: null, source: "unknown", badges: [] }
}
