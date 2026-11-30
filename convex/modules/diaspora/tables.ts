/**
 * Tables de la tranche `diaspora` — ce que DIASPORA.GA ajoute au moteur, et que
 * le moteur générique ne porte pas (DIASPORA.GA PD1, cahier DIASPORA.GA §7, §11) :
 *
 * - `countryHubs` : un hub par pays et ses compteurs MATÉRIALISÉS par le passage
 *   nocturne (jamais calculés à la lecture). L'ouverture d'un pays ne se recopie
 *   pas ici : elle se lit dans `networks.openCountries`, réglage tracé de la console ;
 * - `sponsorships` : les parrainages, retraits compris (le journal reste) ;
 * - `consularAttestations` : les demandes d'attestation consulaire
 *   (`DIASPORA-ATTESTATION-V1`) — l'EMPREINTE du sujet, jamais le sujet ; la
 *   réponse minimale (pays, poste, date), jamais une donnée consulaire ;
 * - `communityImports` : les éléments publics importés de consulat.ga
 *   (`DIASPORA-COMMUNAUTE-V1`, PD5) ;
 * - `memberPrivacy` : les niveaux FINS de la facette et le niveau d'annuaire
 *   (le moteur générique ne connaît que `hidden`, `network` et `root`) ;
 * - `foundingAdmissions` : les admissions FONDATRICES décidées par un opérateur
 *   (EA-01), motif à l'appui, retraits compris (la décision reste au journal).
 *
 * Toutes portent `networkId` : la tranche ne sert que le réseau qu'elle
 * gouverne (`networks.managedBy = "diaspora"`), dans un moteur multi-réseaux.
 * Fichier écrit par la session DIASPORA.GA ; agrégé par `convex/schema.ts`.
 */
import { ATTESTATION_SUBJECT_KINDS, DIRECTORY_VISIBILITY_LEVELS, FIELD_VISIBILITY_LEVELS, FOUNDING_WITHDRAWAL_CAUSES } from "@diaspora-ga/domain"
import { defineTable } from "convex/server"
import { v } from "convex/values"

import { literals } from "../../lib/validators"
import { associationsTables } from "./associationsTables"
import { associationAnnouncementMutesTables } from "./associationAnnouncementMutesTables"
import { serviceRequestsTables } from "./serviceRequestsTables"
import { pageContactsTables } from "./pageContactsTables"
import { serviceReviewsTables } from "./serviceReviewsTables"
import { mutualAidTables } from "./mutualAidTables"
import { arrivalKitTables } from "./arrivalKitTables"
import { mentoringTables } from "./mentoringTables"
import { jobsTables } from "./jobsTables"
import { pilotMetricsTables } from "./pilotMetricsTables"
import { smsTables } from "./smsTables"
import { servicesTables } from "./servicesTables"

/** Niveau fin de visibilité d'un champ de facette (`only_me` ⊂ `connections` ⊂ `country` ⊂ `network`). */
export const fieldVisibilityValidator = literals(FIELD_VISIBILITY_LEVELS)

/** Les niveaux fins des six champs de la facette diaspora (`FACET_FIELDS` du domaine). */
export const facetLevelsValidator = v.object({
  countryOfResidence: fieldVisibilityValidator,
  city: fieldVisibilityValidator,
  postSlug: fieldVisibilityValidator,
  associationIds: fieldVisibilityValidator,
  arrivedAt: fieldVisibilityValidator,
  helpAvailable: fieldVisibilityValidator,
})

export const directoryVisibilityValidator = literals(DIRECTORY_VISIBILITY_LEVELS)

/** Qui a retiré un parrainage : le parrain, la modération, ou le départ de la personne parrainée. */
export const SPONSORSHIP_REVOKERS = ["sponsor", "moderator", "departure"] as const

/** Issue d'une demande d'attestation : en cours, confirmée, non confirmée (sans la raison consulaire), en échec technique. */
export const ATTESTATION_RESULTS = ["pending", "verified", "not_confirmed", "failed"] as const

/** Natures des éléments publics de `DIASPORA-COMMUNAUTE-V1` (copie consommateur du contrat). */
export const COMMUNITY_IMPORT_KINDS = ["consular_posts", "associations", "companies", "events", "communiques"] as const

export const COMMUNITY_IMPORT_STATUSES = ["pending", "applied", "rejected"] as const

export const diasporaTables = {
  ...smsTables,
  sponsorshipCodes: defineTable({
    networkId: v.id("networks"),
    personId: v.id("persons"),
    token: v.string(),
  }).index("by_network_and_person", ["networkId", "personId"])
    .index("by_network_and_token", ["networkId", "token"]),

  countryHubs: defineTable({
    networkId: v.id("networks"),
    /** ISO 3166-1 alpha-2, jamais le Gabon. */
    country: v.string(),
    /** Membres listés dans l'annuaire du pays (opt-in) — publiés au-dessus d'un seuil seulement. */
    members: v.number(),
    associations: v.number(),
    companies: v.number(),
    /** Évènements à venir ouverts au réseau des associations du pays ; zéro non mesuré tant que la date ci-dessous manque. */
    upcomingEvents: v.number(),
    /** Dernier passage nocturne ; absent tant qu'aucun passage n'a compté. */
    countersComputedAt: v.optional(v.number()),
    /** HB-02 : dernier passage qui a compté EXACTEMENT les évènements à venir ; absent, le compteur n'est pas mesuré. */
    upcomingEventsComputedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_network_and_country", ["networkId", "country"]),

  sponsorships: defineTable({
    networkId: v.id("networks"),
    sponsorPersonId: v.id("persons"),
    sponsoredPersonId: v.id("persons"),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(literals(SPONSORSHIP_REVOKERS)),
  })
    .index("by_network_and_sponsor_and_createdAt", ["networkId", "sponsorPersonId", "createdAt"])
    .index("by_network_and_sponsored", ["networkId", "sponsoredPersonId"]),

  consularAttestations: defineTable({
    networkId: v.id("networks"),
    personId: v.id("persons"),
    /** Nature du sujet présenté à consulat.ga (`idnSub` ou `emailHash`)… */
    subjectKind: literals(ATTESTATION_SUBJECT_KINDS),
    /** …et son empreinte : le sujet lui-même n'est jamais conservé. */
    subjectHash: v.string(),
    /** Le consentement `consular_attestation` en vigueur au moment du geste. */
    consentId: v.id("consents"),
    /** Référence opaque transmise à consulat.ga (idempotence de la demande). */
    consentRef: v.string(),
    result: literals(ATTESTATION_RESULTS),
    country: v.optional(v.string()),
    postSlug: v.optional(v.string()),
    since: v.optional(v.number()),
    attestedAt: v.optional(v.number()),
    requestedAt: v.number(),
    respondedAt: v.optional(v.number()),
  })
    .index("by_person_and_requestedAt", ["personId", "requestedAt"])
    .index("by_consentRef", ["consentRef"]),

  communityImports: defineTable({
    networkId: v.id("networks"),
    /** Référence stable de l'élément importé (nature et identifiant public chez consulat.ga). */
    importRef: v.string(),
    kind: literals(COMMUNITY_IMPORT_KINDS),
    status: literals(COMMUNITY_IMPORT_STATUSES),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_network_and_importRef", ["networkId", "importRef"]),

  memberPrivacy: defineTable({
    /** Seule l'empreinte du sujet vérifié est conservée. Une panne ne révoque pas une preuve acquise. */
    consulateLookup: v.optional(v.object({ subjectDigest: v.string(), confirmed: v.boolean(), retryAt: v.number(), requestId: v.optional(v.string()) })),
    /** Déclaration fournie à l'adhésion par WhatsApp, privée comme les réglages du membre. */
    phoneRegistration: v.optional(v.object({ firstName: v.string(), lastName: v.string(), nationality: v.literal("GA"), declaredAt: v.number() })),
    networkId: v.id("networks"),
    personId: v.id("persons"),
    guestProfile: v.optional(v.boolean()),
    facetLevels: facetLevelsValidator,
    directoryVisibility: directoryVisibilityValidator,
    updatedAt: v.number(),
  }).index("by_network_and_person", ["networkId", "personId"]),

  /**
   * EA-01 — une admission FONDATRICE : décision tracée d'un opérateur, qui fait de
   * la personne (déjà membre, rien d'office) un membre « vérifiée » ; en option, la
   * dispense d'ancienneté pour parrainer. Une ligne par décision, jamais réécrite
   * sauf pour son retrait : la décision et son retrait restent au journal. Au plus
   * une admission EN VIGUEUR par personne (sans `withdrawnAt`), et au plus
   * `FOUNDING_COHORT_MAX` dans le réseau. Elle s'éteint avec le départ.
   */
  foundingAdmissions: defineTable({
    networkId: v.id("networks"),
    /** La personne admise : la ligne lui appartient (export, effacement). */
    personId: v.id("persons"),
    /** Le motif de la décision, borné (`assertDecisionReason`). */
    reason: v.string(),
    /** Dispense d'ancienneté pour parrainer, accordée avec la décision (le quota ne change pas). */
    seniorityWaiver: v.boolean(),
    admittedAt: v.number(),
    /** L'opérateur qui a décidé ; absent pour le seul équipement de démonstration (développement local). */
    admittedByPersonId: v.optional(v.id("persons")),
    withdrawnAt: v.optional(v.number()),
    withdrawnBy: v.optional(literals(FOUNDING_WITHDRAWAL_CAUSES)),
    /** L'opérateur qui a retiré la décision (cause `operator`). */
    withdrawnByPersonId: v.optional(v.id("persons")),
    /** Le motif du retrait par un opérateur, borné ; absent pour un départ. */
    withdrawalReason: v.optional(v.string()),
  })
    .index("by_network_and_person", ["networkId", "personId"])
    // En vigueur : `withdrawnAt` absent ; retirées : rangées par date de retrait.
    .index("by_network_and_withdrawnAt", ["networkId", "withdrawnAt"])
    // DP-F1 (antsia#166) : l'export et l'effacement d'une personne lisent ces lignes par index, sans balayage.
    .index("by_admittedByPersonId", ["admittedByPersonId"])
    .index("by_withdrawnByPersonId", ["withdrawnByPersonId"]),

  // Plan global (docs/14 de DIASPORA.GA) : chaque chantier tient ses tables dans son fichier.
  ...servicesTables,
  ...serviceRequestsTables,
  ...pageContactsTables,
  ...associationsTables,
  // AS-09 suite (NP-14) : la sourdine des annonces d'une association, par personne et par page.
  ...associationAnnouncementMutesTables,
  ...serviceReviewsTables,
  ...mutualAidTables,
  ...arrivalKitTables,
  ...mentoringTables,
  ...jobsTables,
  ...pilotMetricsTables,
}
