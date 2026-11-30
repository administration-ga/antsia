/**
 * Manifeste de la tranche `diaspora` — ce qu'elle apporte au moteur, en un lieu :
 * le réseau qu'elle gouverne, l'application qui le sert et sa marque, ses tables,
 * les seaux de débit qu'elle consomme, les finalités de consentement qu'elle lit,
 * les contrats qu'elle consomme, son passage planifié, et la fonctionnalité que
 * chacun de ses fichiers sert (ADR-0041). Aucune fonction ici ; le test de la
 * tranche vérifie que ce manifeste dit vrai (tables du schéma, seaux du moteur,
 * application du catalogue), le cliquet `network-feature-gates` que chaque fichier
 * y est classé et que chaque fonction d'un fichier classé porte sa clé.
 */
import type { NetworkFeature } from "@antsia/social-domain/networkFeatures"
import { ATTESTATION_CONTRACT, DIASPORA_GA_NETWORK_SEED, DIASPORA_GA_NETWORK_SLUG, DIASPORA_GA_SLICE } from "@diaspora-ga/domain"

import type { RateLimitBucket } from "../../lib/rateLimit"

export const DIASPORA_SLICE_MANIFEST = {
  slice: DIASPORA_GA_SLICE,
  network: DIASPORA_GA_NETWORK_SLUG,
  /**
   * L'application du catalogue (`deploy/catalog.json`) qui sert le réseau, et le
   * nom du réseau dans les messages que le moteur envoie à qui vient d'elle (code
   * de connexion, `betterAuth/delivery`).
   */
  application: "diaspora_ga",
  brand: DIASPORA_GA_NETWORK_SEED.name,
  tables: [
    "countryHubs",
    "diasporaSmsPairings",
    "diasporaSmsThreads",
    "diasporaSmsRoutes",
    "diasporaSmsMessages",
    "diasporaSmsDeliveries",
    "sponsorships",
    "sponsorshipCodes",
    "consularAttestations",
    "communityImports",
    "memberPrivacy",
    // EA-01 : admissions fondatrices décidées par un opérateur ou, depuis CH-815 A3, par l'administration
    // du réseau (classées dans `people/dataPolicies.ts` : la personne admise en est propriétaire).
    "foundingAdmissions",
    // Plan global (docs/14 de DIASPORA.GA) : catalogue des services (DG-011/012),
    // demandes et rendez-vous (DG-014/015), adhésions aux associations (DG-010).
    "serviceOffers",
    "serviceRequests",
    "serviceProposals",
    "serviceBookings",
    "serviceReviews",
    "serviceReviewReplies",
    "associationMemberships",
    // AS-09 suite (NP-14) : la sourdine des annonces d'une association, par personne et par page.
    "associationAnnouncementMutes",
    // Vague H : entraide et mentorat (DG-024).
    "aidQuestions",
    "aidAnswers",
    "aidMissions",
    "aidMissionSignups",
    "mentorProfiles",
    "mentorListings",
    "mentoringRequests",
    // Mesure du pilote (G11, DG-027) : agrégats sans contenu privé.
    "pilotMetricsDaily",
    // Talents et emploi (DG-025).
    "jobOffers",
    "jobApplications",
    "talentProfiles",
    // Kit d'arrivée (DG-024 b).
    "kitResources",
    "kitResourceReviews",
    "kitOutdatedFlags",
    // IM-06 : prises de contact avec une page et réglage d'accueil de la page.
    "pageContacts",
    "pageContactSettings",
  ],
  rateLimits: [
    "icomSms.pair",
    "icomSms.send",
    "icomSms.webhook",
    "network.join",
    "network.leave",
    "person.facet",
    // EA-01 : les décisions d'admission fondatrice consomment le budget « adhésions » des opérateurs.
    "operator.membership",
    "diaspora.sponsor",
    "diaspora.sponsor.revoke",
    "diaspora.attestation.request",
    // Plan global : mise en relation et associations (seaux posés par ANTSIA le 18/10/2026).
    "diaspora.service.offer",
    "diaspora.service.request",
    "diaspora.service.respond",
    "diaspora.service.booking",
    "diaspora.service.review",
    "diaspora.association.membership",
    "diaspora.association.manage",
    // Vague H (entraide, kit d'arrivée, mentorat, emploi, modération par pays), seaux du 18/10/2026.
    "diaspora.aid.post",
    "diaspora.aid.answer",
    "diaspora.aid.manage",
    "diaspora.kit.write",
    "diaspora.kit.review",
    "diaspora.mentor.profile",
    "diaspora.mentor.request",
    "diaspora.mentor.respond",
    "diaspora.job.offer",
    "diaspora.job.apply",
    "diaspora.job.review",
    "diaspora.talent.profile",
    "diaspora.moderation.decide",
    // IM-06 : prise de contact avec une page.
    "diaspora.pageContact.request",
    "diaspora.pageContact.respond",
  ] as const satisfies readonly RateLimitBucket[],
  consentPurposes: ["social_profile", "directory", "consular_attestation"],
  contracts: [ATTESTATION_CONTRACT, "DIASPORA-COMMUNAUTE-V1"],
  /** Passages planifiés de la tranche (`convex/crons.ts`, fichier du moteur, lignes déléguées). */
  scheduled: [
    "modules/diaspora/hubs:refreshHubCounters",
    "modules/diaspora/serviceRequests:expireDueServiceRequests",
    "modules/diaspora/mentoring:expireDueMentoringRequests",
    "modules/diaspora/pilotMetrics:refreshPilotMetrics",
    "modules/diaspora/jobs:closeExpiredJobOffers",
  ],
  /**
   * ADR-0041 — la fonctionnalité que sert chaque fichier de la tranche, ou `core` (le socle,
   * toujours servi). Toute fonction de réseau (`networkQuery`, `networkMutation`,
   * `networkAction`) d'un fichier classé porte l'option `feature` de sa clé ; un fichier
   * nouveau s'y classe avant d'exister (cliquet `network-feature-gates`).
   */
  featureFiles: {
    "arrivalKit.ts": "arrivalKit",
    "arrivalKitTables.ts": "arrivalKit",
    // AS-09 (antsia#179) : l'annonce aux adhérents vit dans le groupe de l'association.
    "associationAnnouncements.ts": "groupsAndEvents",
    // AS-09 suite (NP-14) : la sourdine des annonces suit l'annonce.
    "associationAnnouncementMutesTables.ts": "groupsAndEvents",
    "associationEventRules.ts": "groupsAndEvents",
    "associationGroups.ts": "groupsAndEvents",
    "associations.ts": "pages",
    "associationsTables.ts": "pages",
    "attestation.ts": "core",
    "communityNotifications.ts": "core",
    "consulateLookup.ts": "core",
    "contentCounters.ts": "core",
    "contentPreferences.ts": "core",
    "conversationContexts.ts": "core",
    "conversationSync.ts": "core",
    "demoAccounts.ts": "core",
    // CH-817 E4 : les publications d'exemple des comptes de démonstration (mutation interne, aucune fonction de réseau).
    "demoContent.ts": "core",
    "directory.ts": "core",
    "facet.ts": "core",
    "facts.ts": "core",
    "founders.ts": "core",
    "guestAccess.ts": "core",
    "guestReading.ts": "core",
    "hubEvents.ts": "groupsAndEvents",
    "hubPages.ts": "pages",
    "hubs.ts": "core",
    "jobs.ts": "jobs",
    "jobsTables.ts": "jobs",
    "manifest.ts": "core",
    "membership.ts": "core",
    "mentoring.ts": "mentoring",
    "mentoringTables.ts": "mentoring",
    "moderationContent.ts": "core",
    "moderationCountry.ts": "core",
    "moderationDesk.ts": "core",
    "moderationTargets.ts": "core",
    "mutualAid.ts": "mutualAid",
    "mutualAidTables.ts": "mutualAid",
    // CH-815 A3 (ADR-0042) : le tableau de bord du réseau, pour son administration.
    "networkSettings.ts": "core",
    // IM-06 : écrire à une page passe par sa fiche ; servi avec les pages.
    "pageContacts.ts": "pages",
    "pageContactsTables.ts": "pages",
    "pilotMetrics.ts": "pilotMetrics",
    "pilotMetricsTables.ts": "pilotMetrics",
    "profile.ts": "core",
    "seed.ts": "core",
    "serviceNotifications.ts": "services",
    "serviceRequests.ts": "services",
    "serviceRequestsTables.ts": "services",
    "serviceReviews.ts": "services",
    "serviceReviewsTables.ts": "services",
    "services.ts": "services",
    "servicesTables.ts": "services",
    "sms.ts": "core",
    "smsBird.ts": "core",
    "smsTables.ts": "core",
    "smsWebhook.ts": "core",
    "suggestions.ts": "core",
    "tables.ts": "core",
    "validators.ts": "core",
  } satisfies Readonly<Record<string, NetworkFeature | "core">>,
} as const
