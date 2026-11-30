/**
 * Sourdine des annonces d'une association (AS-09 suite, NP-14 du plan 13 de DIASPORA.GA) —
 * PROPRIÉTAIRE : la session DIASPORA.GA ; agrégée par `tables.ts`, donc par `convex/schema.ts`.
 *
 * `associationAnnouncementMutes` : UNE ligne par personne, par réseau et par page d'association,
 * posée par la personne elle-même (« Couper les annonces »), retirée par elle (« Rétablir »). Sa
 * présence suffit : l'avis `association_announcement` de CETTE association ne s'écrit plus pour
 * elle, les autres avis sociaux restent entiers et son adhésion au groupe ne change pas. Aucun nom,
 * aucune coordonnée : la carte de l'association est relue à la lecture.
 *
 * Effacement et export (`people/dataPolicies.ts`) : la ligne appartient à la personne
 * (`personId`), lue par l'index préfixé du réseau ; elle part avec elle.
 */
import { defineTable } from "convex/server"
import { v } from "convex/values"

export const associationAnnouncementMutesTables = {
  associationAnnouncementMutes: defineTable({
    networkId: v.id("networks"),
    /** La personne qui ne veut plus être prévenue des annonces de cette association. */
    personId: v.id("persons"),
    /** La page de l'association dont les annonces sont coupées. */
    pageId: v.id("pages"),
    createdAt: v.number(),
  })
    // L'avis s'écrit-il ? Une ligne au plus par personne et par association (réglage et porte d'écriture).
    .index("by_network_and_person_and_page", ["networkId", "personId", "pageId"])
    // Mes associations en sourdine, les plus récentes d'abord (ligne des réglages des avis).
    .index("by_network_and_person_and_createdAt", ["networkId", "personId", "createdAt"]),
}
