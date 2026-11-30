/**
 * Tables de la prise de contact avec une page DIASPORA.GA (IM-06 du plan 04, AS-07 du plan 07) —
 * PROPRIÉTAIRE : la session DIASPORA.GA ; agrégées par `tables.ts`, donc par `convex/schema.ts`.
 *
 * Une personne écrit à une page sans coordonnée : un motif pris dans une liste fermée et un premier
 * message en texte seul. L'équipe accepte (la conversation de nature `diasporaPageContact` s'ouvre,
 * la page y répond d'une seule voix) ou décline par un motif fermé. Aucune référence au signataire
 * qui a décidé n'est gardée : la page parle d'une seule voix, et rien de personnel ne survit à
 * l'effacement d'un membre de l'équipe.
 *
 * Effacement et export (`people/dataPolicies.ts`) : `pageContacts` appartient au DEMANDEUR
 * (`requesterPersonId`) ; sa conversation le suit (parent `pageContactId` des fils contextuels).
 * `pageContactSettings` est un réglage de PAGE, sans aucune référence personnelle.
 */
import { PAGE_CONTACT_CLOSERS, PAGE_CONTACT_DECLINE_REASONS, PAGE_CONTACT_REASONS, PAGE_CONTACT_STATUSES } from "@diaspora-ga/domain"
import { defineTable } from "convex/server"
import { v } from "convex/values"

import { literals } from "../../lib/validators"

export const pageContactStatusValidator = literals(PAGE_CONTACT_STATUSES)
export const pageContactReasonValidator = literals(PAGE_CONTACT_REASONS)
export const pageContactDeclineReasonValidator = literals(PAGE_CONTACT_DECLINE_REASONS)
export const pageContactCloserValidator = literals(PAGE_CONTACT_CLOSERS)

export const pageContactsTables = {
  pageContacts: defineTable({
    networkId: v.id("networks"),
    /** La page à qui l'on écrit : ses signataires VIVANTS répondent, d'une seule voix. */
    pageId: v.id("pages"),
    requesterPersonId: v.id("persons"),
    reason: pageContactReasonValidator,
    /** Le premier message, normalisé, texte seul, sans coordonnée ni adresse exacte. */
    message: v.string(),
    status: pageContactStatusValidator,
    /** Le consentement explicite à montrer son nom publié à l'équipe de la page, horodaté. */
    identityConsentAt: v.number(),
    /** Même clé et même empreinte = même prise de contact. */
    idempotencyKey: v.string(),
    idempotencyFingerprint: v.string(),
    acceptedAt: v.optional(v.number()),
    declinedAt: v.optional(v.number()),
    /** Le motif fermé d'un refus, dit au demandeur sans nom de signataire. */
    declineReason: v.optional(pageContactDeclineReasonValidator),
    closedAt: v.optional(v.number()),
    closedBy: v.optional(pageContactCloserValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    // Mes prises de contact, des plus récemment mises à jour.
    .index("by_network_and_requester_and_updatedAt", ["networkId", "requesterPersonId", "updatedAt"])
    // Le rejeu idempotent d'un envoi.
    .index("by_network_and_requester_and_idempotencyKey", ["networkId", "requesterPersonId", "idempotencyKey"])
    // Une seule prise de contact en cours par personne et par page.
    .index("by_network_and_requester_and_page_and_status", ["networkId", "requesterPersonId", "pageId", "status"])
    // La dernière prise de contact d'une personne avec une page (l'entrée de la fiche, refus compris).
    .index("by_network_and_requester_and_page_and_updatedAt", ["networkId", "requesterPersonId", "pageId", "updatedAt"])
    // Les prises de contact reçues par une page, toutes ou par état.
    .index("by_network_and_page_and_updatedAt", ["networkId", "pageId", "updatedAt"])
    .index("by_network_and_page_and_status_and_updatedAt", ["networkId", "pageId", "status", "updatedAt"]),

  /** Une ligne par page au plus : l'absence de ligne vaut « fermée aux prises de contact ». */
  pageContactSettings: defineTable({
    networkId: v.id("networks"),
    pageId: v.id("pages"),
    acceptsContacts: v.boolean(),
    updatedAt: v.number(),
  }).index("by_network_and_page", ["networkId", "pageId"]),
}
