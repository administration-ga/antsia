// Dupliqué de socle/convex/modules/reseauPersonnel/tables.ts (l. 347-366, `reseauPersonnel_contentReports`) @ ad2e7fdc2 — adaptations : `networkId` (le réseau du contenu signalé : c'est la file de SES modérateurs) ; personnes ; motifs et statuts du domaine ; `by_status_and_createdAt` préfixé par le réseau ; `by_post` lu par la cascade de suppression d'un groupe ; `by_comment` non recopié (D35).
/**
 * Signalements — un lecteur signale une publication ou un commentaire ; la file
 * du réseau du contenu les reçoit. La modération à l'échelle (équipes, sanctions,
 * recours, relecture) arrive en PA5 sur cette table.
 */
import { CONTENT_REPORT_REASONS, CONTENT_REPORT_STATUSES, REPORT_LEGAL_BASES } from "@antsia/social-domain/moderation"
import { MODERATION_SURFACES, SANCTION_KINDS } from "@antsia/social-domain/moderationPolicy"
import { JUDICIAL_LIFT_CAUSES, JUDICIAL_MEASURE_KINDS, JUDICIAL_MEASURE_STATUSES, JUDICIAL_TARGET_KINDS, RESTRICTABLE_FEATURES } from "@antsia/social-domain/judicialMeasures"
import { defineTable } from "convex/server"
import { v } from "convex/values"

import { literals } from "../../lib/validators"

export const contentReportReasonValidator = literals(CONTENT_REPORT_REASONS)
export const contentReportStatusValidator = literals(CONTENT_REPORT_STATUSES)
export const reportLegalBasisValidator = literals(REPORT_LEGAL_BASES)
export const moderationSurfaceValidator = literals(MODERATION_SURFACES)
export const sanctionKindValidator = literals(SANCTION_KINDS)
export const moderationTargetValidator = v.union(
  v.object({ kind: v.literal("commercialMessage"), id: v.id("commercialMessages") }),
  // CC-2b (ADR-0025) : surface UNIQUE des messages contextuels ; la nature du fil est dérivée côté serveur.
  v.object({ kind: v.literal("contextualMessage"), id: v.id("contextualMessages") }),
  v.object({ kind: v.literal("professionalProfile"), id: v.id("professionalProfiles") }),
  v.object({ kind: v.literal("professionalCollaboration"), id: v.id("professionalCollaborations") }),
  v.object({ kind: v.literal("editorialVersion"), id: v.id("editorialVersions") }),
  v.object({ kind: v.literal("editorialMedia"), id: v.id("editorialMedia") }),
  v.object({ kind: v.literal("post"), id: v.id("posts") }),
  v.object({ kind: v.literal("comment"), id: v.id("postComments") }),
  v.object({ kind: v.literal("groupMessage"), id: v.id("groupMessages") }),
  v.object({ kind: v.literal("event"), id: v.id("events") }),
  v.object({ kind: v.literal("page"), id: v.id("pages") }),
  v.object({ kind: v.literal("person"), id: v.id("persons") }),
  v.object({ kind: v.literal("live"), id: v.id("liveSessions") }),
  // DL-03 (plan 04) : le commentaire d'un direct — signalable, et relu à l'écriture comme un commentaire du fil.
  v.object({ kind: v.literal("liveComment"), id: v.id("liveComments") }),
  v.object({ kind: v.literal("story"), id: v.id("stories") }),
  v.object({ kind: v.literal("album"), id: v.id("albums") }),
  v.object({ kind: v.literal("serviceReview"), id: v.id("serviceReviews") }),
  v.object({ kind: v.literal("serviceReviewReply"), id: v.id("serviceReviewReplies") }),
  v.object({ kind: v.literal("commerceOffer"), id: v.id("commerceCatalogHeads") }),
  v.object({ kind: v.literal("commerceStorefront"), id: v.id("commerceCatalogHeads") }),
  // P15 : offre d'emploi reflétée, contenu public de la page (jamais une candidature).
  v.object({ kind: v.literal("commerceJob"), id: v.id("commerceJobHeads") }),
  // MC-01 (plan 12) : la fiche et les règles d'un groupe thématique ; un message personnel d'iCom,
  // signalable par une partie au fil seulement — le dossier ne garde que la référence, jamais le texte.
  v.object({ kind: v.literal("thematicGroup"), id: v.id("thematicGroups") }),
  v.object({ kind: v.literal("personalMessage"), id: v.id("personalMessages") }),
  // Vague H DIASPORA.GA (G9, ajout délégué) : contenus de l'entraide, du mentorat, du kit d'arrivée et de l'emploi.
  v.object({ kind: v.literal("diasporaAidQuestion"), id: v.id("aidQuestions") }),
  v.object({ kind: v.literal("diasporaAidAnswer"), id: v.id("aidAnswers") }),
  v.object({ kind: v.literal("diasporaAidMission"), id: v.id("aidMissions") }),
  v.object({ kind: v.literal("diasporaMentorProfile"), id: v.id("mentorProfiles") }),
  v.object({ kind: v.literal("diasporaMentoringRequest"), id: v.id("mentoringRequests") }),
  v.object({ kind: v.literal("diasporaKitResource"), id: v.id("kitResources") }),
  v.object({ kind: v.literal("diasporaJobOffer"), id: v.id("jobOffers") }),
  v.object({ kind: v.literal("diasporaTalentProfile"), id: v.id("talentProfiles") }),
  v.object({ kind: v.literal("diasporaJobApplication"), id: v.id("jobApplications") }),
  // IM-06 suite : le premier message d'une prise de contact avec une page, signalable par l'équipe vivante de la page.
  v.object({ kind: v.literal("diasporaPageContact"), id: v.id("pageContacts") }),
)

export const moderationTables = {
  reports: defineTable({
    networkId: v.id("networks"), target: moderationTargetValidator, targetKind: moderationSurfaceValidator, targetId: v.string(),
    reporterPersonId: v.optional(v.id("persons")), ownerPersonId: v.optional(v.id("persons")), reason: v.string(),
    source: v.optional(v.union(v.literal("reader"), v.literal("pre_review"))),
    teamId: v.optional(v.id("moderationTeams")), level: v.union(v.literal("team"), v.literal("network"), v.literal("platform")),
    status: contentReportStatusValidator, removedTarget: v.optional(v.boolean()), createdAt: v.number(), updatedAt: v.number(),
    reviewedAt: v.optional(v.number()), reviewedByPersonId: v.optional(v.id("persons")), decisionReason: v.optional(v.string()),
    // SU01d (ordonnance n° 0011/PR/2026, art. 24, 32, 33) : le délai légal posé à la transmission, absent hors délai légal ;
    // le réseau où le DÉCLARANT a signalé (sa cloche), distinct du réseau du contenu ; les dates de ses deux avis.
    legalBasis: v.optional(reportLegalBasisValidator), dueAt: v.optional(v.number()), reporterNetworkId: v.optional(v.id("networks")),
    acknowledgedAt: v.optional(v.number()), reporterNotifiedAt: v.optional(v.number()),
  }).index("by_reporter_target", ["reporterPersonId", "targetKind", "targetId"])
    .index("by_network_status_createdAt", ["networkId", "status", "createdAt"])
    .index("by_team_status_createdAt", ["teamId", "status", "createdAt"])
    // SU01d : la file des délais légaux, l'échéance la plus proche d'abord ; `dueAt` absent = file ordinaire.
    .index("by_network_status_dueAt", ["networkId", "status", "dueAt"])
    .index("by_team_status_dueAt", ["teamId", "status", "dueAt"])
    // SU01d : les échéances tombées pendant une période, tous statuts mêlés, pour la transparence publiée.
    .index("by_network_dueAt", ["networkId", "dueAt"])
    // SU01d : « Mes signalements », le plus récent d'abord.
    .index("by_reporter_createdAt", ["reporterPersonId", "createdAt"])
    .index("by_owner_createdAt", ["ownerPersonId", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_target_status", ["targetKind", "targetId", "status"])
    .index("by_network_createdAt", ["networkId", "createdAt"])
    .index("by_reviewedByPersonId", ["reviewedByPersonId"])
    .index("by_target_id", ["target.id"]),
  moderationTeams: defineTable({
    networkId: v.id("networks"), name: v.string(), scope: v.optional(moderationSurfaceValidator),
    // CH-815 A3 (ADR-0042) : le pays de l'équipe (ISO 3166-1 alpha-2), facultatif, posé par l'administration du
    // réseau. Il délimite la compétence : un dossier va à l'équipe du pays du contenu, puis de sa nature
    // (`moderation/routing`) ; aucun index : 100 équipes actives au plus, relues par `by_network_active`.
    country: v.optional(v.string()),
    active: v.boolean(), createdAt: v.number(),
  }).index("by_network_active", ["networkId", "active"]),
  moderationTeamMembers: defineTable({ networkId: v.id("networks"), teamId: v.id("moderationTeams"), personId: v.id("persons"), active: v.boolean(), updatedAt: v.number() })
    .index("by_team_person", ["teamId", "personId"])
    .index("by_person_active", ["personId", "active"]),
  sanctions: defineTable({
    networkId: v.id("networks"), reportId: v.id("reports"), personId: v.id("persons"), kind: sanctionKindValidator,
    status: v.union(v.literal("active"), v.literal("expired"), v.literal("revoked")), reason: v.string(),
    until: v.optional(v.number()), createdAt: v.number(), updatedAt: v.number(),
    previousMembershipStatus: v.optional(v.union(v.literal("en_attente"), v.literal("declaree"), v.literal("verifiee"))),
    target: moderationTargetValidator,
  }).index("by_person_status", ["personId", "status"])
    .index("by_status_until", ["status", "until"])
    .index("by_report", ["reportId"])
    .index("by_target_id", ["target.id"]),
  appeals: defineTable({
    networkId: v.id("networks"), reportId: v.id("reports"), personId: v.id("persons"), reason: v.string(),
    level: v.union(v.literal("network"), v.literal("platform")), status: v.union(v.literal("open"), v.literal("upheld"), v.literal("overturned")),
    createdAt: v.number(), updatedAt: v.number(), decisionReason: v.optional(v.string()), reviewedByPersonId: v.optional(v.id("persons")),
  }).index("by_report_level", ["reportId", "level"])
    .index("by_person_createdAt", ["personId", "createdAt"])
    .index("by_network_status_createdAt", ["networkId", "status", "createdAt"])
    .index("by_level_status_createdAt", ["level", "status", "createdAt"])
    .index("by_reviewedByPersonId", ["reviewedByPersonId"]),
  blockedTerms: defineTable({ networkId: v.id("networks"), term: v.string(), active: v.boolean(), updatedAt: v.number() })
    .index("by_network_active", ["networkId", "active"])
    .index("by_network_term", ["networkId", "term"]),
  moderationPolicies: defineTable({ networkId: v.id("networks"), surface: moderationSurfaceValidator, preReview: v.boolean(), maxLinks: v.number(), maxWrites: v.number(), windowMs: v.number(), updatedAt: v.number() })
    .index("by_network_surface", ["networkId", "surface"]),
  moderationContentStates: defineTable({
    networkId: v.id("networks"), targetKind: moderationSurfaceValidator, targetId: v.string(), ownerPersonId: v.optional(v.id("persons")), ownerPageId: v.optional(v.id("pages")),
    status: v.union(v.literal("published"), v.literal("pending_review"), v.literal("removed")), createdAt: v.number(), updatedAt: v.number(),
  }).index("by_target", ["targetKind", "targetId"])
    .index("by_network_status_updatedAt", ["networkId", "status", "updatedAt"])
    .index("by_network_owner_updatedAt", ["networkId", "ownerPersonId", "updatedAt"])
    .index("by_network_page_updatedAt", ["networkId", "ownerPageId", "updatedAt"])
    .index("by_targetId", ["targetId"]),
  moderationTransparency: defineTable({ networkId: v.id("networks"), periodStart: v.number(), periodEnd: v.number(), cases: v.number(), distinctAuthors: v.number(), actioned: v.number(), dismissed: v.number(), generatedAt: v.number(),
    // SU01d : les échéances légales TOMBÉES pendant la période, tenues ou manquées, et la borne inférieure de
    // leurs auteurs distincts ; absentes d'une période mesurée avant SU01d.
    legalMet: v.optional(v.number()), legalMissed: v.optional(v.number()), legalAuthors: v.optional(v.number()) })
    .index("by_network_period", ["networkId", "periodStart"]),
  contentReports: defineTable({
    networkId: v.id("networks"),
    targetKind: v.union(v.literal("post"), v.literal("comment")),
    postId: v.id("posts"),
    commentId: v.optional(v.id("postComments")),
    reporterPersonId: v.id("persons"),
    reportId: v.optional(v.id("reports")),
    reason: contentReportReasonValidator,
    /** La note du déclarant (bornée) — jamais son identité dans une file. */
    note: v.optional(v.string()),
    status: contentReportStatusValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
    reviewedAt: v.optional(v.number()),
    reviewedByPersonId: v.optional(v.id("persons")),
    decisionReason: v.optional(v.string()),
  })
    // Un signalement par (déclarant, cible) : le second se dédoublonne.
    .index("by_reporter_target", ["reporterPersonId", "targetKind", "postId", "commentId"])
    // La file d'un réseau, par statut, la plus ancienne d'abord.
    .index("by_network_status_createdAt", ["networkId", "status", "createdAt"])
    // Les signalements d'une publication (cascade de la suppression d'un groupe).
    .index("by_post", ["postId"])
    .index("by_reportId", ["reportId"])
    .index("by_reviewedByPersonId", ["reviewedByPersonId"]),
  /**
   * SU01h (ordonnance n° 0011/PR/2026, art. 39 à 44) — une mesure sur ordre du juge (référé numérique),
   * exécutée tout de suite par un opérateur et confirmée ensuite par un SECOND (décision du propriétaire
   * du 9/11/2026). La cible : un contenu ou un compte de la modération, ou un réseau (art. 44). La référence
   * de l'ordonnance est bornée, sans pièce jointe ; le correctif et l'étiquette d'origine sont le texte
   * ordonné, borné. `subjectPersonId` : la personne visée (le compte, ou l'auteur du contenu), qui voit la
   * mesure dans `/mes-donnees`. `effects` : ce que CETTE mesure a changé (suspension racine, page hors
   * ligne, contenu retiré), à défaire à la levée ou à transmettre à une mesure encore vivante sur la même
   * cible. Le motif de chaque geste vit dans le journal (`engineAudit`), pas ici.
   */
  judicialMeasures: defineTable({
    networkId: v.id("networks"),
    kind: literals(JUDICIAL_MEASURE_KINDS),
    target: v.union(...moderationTargetValidator.members, v.object({ kind: v.literal("network"), id: v.id("networks") })),
    targetKind: literals(JUDICIAL_TARGET_KINDS),
    targetId: v.string(),
    subjectPersonId: v.optional(v.id("persons")),
    orderReference: v.string(),
    feature: v.optional(literals(RESTRICTABLE_FEATURES)),
    correctionText: v.optional(v.string()),
    originLabel: v.optional(v.string()),
    status: literals(JUDICIAL_MEASURE_STATUSES),
    startsAt: v.number(),
    endsAt: v.optional(v.number()),
    executedAt: v.number(),
    createdByPersonId: v.id("persons"),
    confirmedAt: v.optional(v.number()),
    confirmedByPersonId: v.optional(v.id("persons")),
    meritsActionNotedAt: v.optional(v.number()),
    effects: v.object({ membershipSuspended: v.boolean(), pageDeactivated: v.boolean(), contentRemoved: v.boolean() }),
    liftedAt: v.optional(v.number()),
    liftCause: v.optional(literals(JUDICIAL_LIFT_CAUSES)),
    liftedByPersonId: v.optional(v.id("persons")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    // La levée à l'échéance (passage d'une minute) ; `endsAt` absent : jusqu'à mainlevée ou caducité.
    .index("by_status_endsAt", ["status", "endsAt"])
    // La purge des mesures levées, au terme de la conservation.
    .index("by_status_liftedAt", ["status", "liftedAt"])
    // Les gardes : ce qui tient une cible (compte, page, contenu, réseau).
    .index("by_target_status", ["targetKind", "targetId", "status"])
    // Les mesures d'un genre (déréférencements, restrictions et suspensions d'accès vivants).
    .index("by_kind_status", ["kind", "status"])
    .index("by_status_createdAt", ["status", "createdAt"])
    .index("by_network_createdAt", ["networkId", "createdAt"])
    // « Mes données » : les mesures qui visent la personne, la plus récente d'abord.
    .index("by_subject_createdAt", ["subjectPersonId", "createdAt"])
    .index("by_confirmedByPersonId", ["confirmedByPersonId"])
    .index("by_createdByPersonId", ["createdByPersonId"])
    .index("by_liftedByPersonId", ["liftedByPersonId"])
    .index("by_target_id", ["target.id"]),
}

/** SU01h : la cible d'une mesure sur ordre du juge — un contenu ou un compte de la modération, ou un réseau. */
export const judicialMeasureTargetValidator = moderationTables.judicialMeasures.validator.fields.target
