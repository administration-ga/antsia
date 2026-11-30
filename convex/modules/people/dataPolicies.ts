/** Dispositions explicites : une nouvelle table doit être classée avant codegen/verify. */
export const DATA_TABLE_POLICIES: Record<string, { shared?: boolean; owners?: readonly string[]; parents?: readonly string[] }> = {
  diasporaSmsPairings: {owners: ["personId"]},
  diasporaSmsThreads: {owners: ["personId"]},
  diasporaSmsRoutes: {parents: ["threadId"]},
  diasporaSmsMessages: {owners: ["personId"], parents: ["threadId"]},
  diasporaSmsDeliveries: {shared: true},
  networks: {shared: true},
  networkSettingsHistory: {shared: true},
  // ADR-0041 : réglage du réseau (une ligne par fonctionnalité), qui l'a posé n'en fait pas une donnée personnelle.
  networkFeatures: {shared: true},
  persons: {},
  identityLinks: {},
  idnProofs: {},
  // ADR-0044 : pré-remplissage éphémère de l'accueil (24 h), rangé sous l'utilisateur Better Auth ; aucune
  // référence de personne : exporté et effacé par `erasure.ts` (hors du parcours générique, comme `idnProofs`).
  idnPrefills: {},
  networkMemberships: {},
  personFacets: {},
  consents: {},
  peopleDirectory: {},
  handleHistory: {},
  operators: {owners: ["personId"]},
  operatorSessionProofs: {owners: ["personId"]},
  networkArchiveRequests: {shared: true},
  consoleIncidents: {shared: true},
  consoleMetrics: {shared: true},
  // PA10 : agrégat technique global, aucun nom/argument/erreur de tâche copié.
  operationalSnapshots: {shared: true},
  // Agrégats publics PA8 : aucun identifiant personnel ni contenu dans ces lignes.
  publicSnapshots: {shared: true},
  publicAggregateJobs: {shared: true},
  devOtpCodes: {},
  // CH-817 : porte des comptes de démonstration — empreintes HMAC seulement (numéro, code, jeton),
  // aucune référence de personne ni contenu : rien à exporter, rien à rattacher à une personne.
  demoGateAllowlist: {shared: true},
  demoGateChallenges: {shared: true},
  demoGateSessions: {shared: true},
  engineAudit: {shared: true},
  posts: {owners: ["authorPersonId"]},
  // Le lecteur possède sa projection ; l'auteur conserve la propriété du post.
  feedEntries: {owners: ["personId"], parents: ["postId"]},
  feedCursors: {owners: ["personId"]},
  feedFanoutJobs: {owners: [], parents: ["postId"]},
  postReactions: {parents: ["postId"]},
  postComments: {owners: ["authorPersonId"],parents: ["postId"]},
  postReactionShards: {parents: ["postId"]},
  // SD-12 : référence dérivée d'une publication publique ; elle part avec elle, sans personne.
  postTags: {parents: ["postId"]},
  fileScans: {owners: ["uploadedByPersonId"]},
  // Réservation technique d'une copie PA9 avant admission : suit son miroir.
  fileStagingReservations: {owners: [], parents: ["mirrorId"]},
  connections: {},
  personBlocks: {owners: ["blockerPersonId", "targetPersonId"]},
  follows: {},
  notifications: {owners: ["recipientPersonId"]},
  // PG-02 : les règles d'un groupe sont son contenu collectif (comme la description), effacées avec lui ;
  // la version acceptée (`acceptedRulesVersion`, `acceptedRulesAt`) suit l'appartenance : exportée et effacée avec elle.
  thematicGroups: {shared: true},
  thematicGroupMembers: {},
  thematicGroupInvites: {owners: ["inviteePersonId","invitedByPersonId"]},
  commercialThreads: {owners: ["requesterPersonId"]},
  commercialMessages: {owners: ["senderPersonId"], parents: ["threadId"]},
  shopContactMandates: {owners: ["personId"]},
  // P16 : un blocage est une intention de PAIRE (boutique, demandeur) qui survit à la purge du fil.
  // Il suit le demandeur et son fil ; le membre d'équipe qui l'a posé côté boutique n'en est
  // qu'une référence d'audit, anonymisée à son effacement : la protection de la boutique demeure.
  commercialBlocks: {owners: ["requesterPersonId"], parents: ["threadId"]},
  commercialReadStates: {owners: ["personId"], parents: ["threadId"]},
  shopContactSettings: {shared: true},
  commercialNetworkPolicies: {shared: true},
  shopCommerceBuyerSubjects: {owners: ["personId"]},
  commercialCrmTransfers: {owners: ["personId"]},
  // CC-2b (ADR-0025) : conversations contextuelles. Le fil suit son OBJET (aucun propriétaire
  // direct : un tableau vide empêche le repli sur ses clés personnelles) et disparaît avec lui ;
  // un message en voix de personne est à son auteur, en voix de page il reste à la page (le
  // signataire n'en est qu'une référence d'audit, anonymisée) ; l'état personnel suit la personne
  // et son fil ; la politique est une configuration.
  contextualThreads: {owners: [], parents: ["serviceRequestId", "mentoringRequestId", "jobApplicationId", "professionalCollaborationId", "pageContactId"]},
  contextualMessages: {owners: ["authorPersonId"], parents: ["threadId"]},
  contextualPersonStates: {owners: ["personId"], parents: ["threadId"]},
  contextualPolicies: {shared: true},
  personalThreads: {shared: true},
  // Presse : contenu de page ; la signature technique ne donne pas la propriété du contenu collectif.
  editorialMedia: {owners: []},
  editorialGrants: {owners: ["personId"]},
  editorialArticles: {owners: []},
  editorialVersions: {owners: []},
  editorialEvents: {owners: []},
  editorialSocialLinks: {owners: []},
  editorialAssets: {owners: ["uploadedByPersonId"]},
  professionalProfiles: {owners: ["personId"]},
  // La proposition et son contexte privé disparaissent avec l'une des parties.
  professionalCollaborations: {owners: ["fromPersonId", "toPersonId"]},
  personalMessages: {owners: ["senderPersonId"]},
  personalMessageReactions: {parents: ["messageId"]},
  personalTyping: {},
  unreadTotals: {},
  groupThreads: {shared: true},
  groupMembers: {},
  groupInvites: {owners: ["inviteePersonId","invitedByPersonId"]},
  groupInviteLinks: {owners: ["createdByPersonId"]},
  groupMessages: {owners: ["senderPersonId"]},
  groupMessageReactions: {parents: ["messageId"]},
  groupMessageHides: {parents: ["messageId"]},
  groupTyping: {},
  events: {owners: ["organizerPersonId"]},
  eventParticipants: {owners: ["personId"],parents: ["eventId"]},
  // SD-01 : une Story est purgée (ligne, vues, blob) au passage de purge qui suit ses 24 h ou son retrait —
  // SAUF sous signalement ouvert (`open`, `reviewing`) : elle est alors conservée, lisible par la seule
  // modération et invisible des membres, jusqu'à la décision ; le passage suivant l'efface. Aucune borne
  // n'est posée avant la décision (un dossier sans délai légal peut attendre) : à valider par le propriétaire
  // et le juriste. L'effacement de son auteur, lui, n'attend pas : la ligne et son blob partent avec lui.
  stories: {owners: ["authorPersonId"]},
  storyViews: {parents: ["storyId"]},
  suggestionDismissals: {},
  pages: {shared: true},
  pageFollows: {},
  pageSignatories: {owners: ["personId"]},
  // PG-01 : pièces purgées au retrait (aussitôt) et, pour une demande tranchée, au terme de
  // `PAGE_CLAIM_EVIDENCE_RETENTION_DAYS` (90 j, à valider par le propriétaire et le juriste) ;
  // la revendication (décision et motif) part avec l'effacement de son demandeur.
  pageClaims: {owners: ["claimantPersonId"]},
  pageIdentityHistory: {shared: true},
  // Boutiques (P07) : un brouillon SANS page est à son préparateur (effacé avec son
  // logo) ; une boutique portée par une page est un contenu de la page (la trace du
  // préparateur et du consentement est retirée, la vitrine des autres gérants demeure).
  shops: {owners: ["ownerPersonId"]},
  // Politique de publication d'un réseau : configuration, aucune donnée personnelle.
  shopNetworkPolicies: {shared: true},
  shopCommerceSubjects: {owners: ["personId"]},
  shopCommerceShopRefs: {parents: ["shopId"]},
  shopCommerceLinks: {owners: ["personId"], parents: ["shopId"]},
  shopCommerceLinkChallenges: {owners: ["personId"], parents: ["shopId"]},
  shopCommerceLinkCommands: {owners: ["personId"], parents: ["challengeId"]},
  // P09 : catalogue de la page, jamais propriété personnelle de son signataire.
  shopCatalogPolicies: {shared: true},
  shopCheckoutPolicies: {shared: true},
  checkoutAttempts: {owners: ["personId"]},
  checkoutRequests: {owners: ["personId"]},
  checkoutClientIntentFences: {owners: ["personId"]},
  // P12 : paramètres collectifs ; reçus et tentatives strictement personnels.
  shopPaymentPolicies: {shared: true},
  shopPaymentOptions: {owners: ["personId"]},
  shopPaymentAttempts: {owners: ["personId"]},
  shopPaymentRequests: {owners: ["personId"]},
  shopPurchaseSnapshots: {owners: ["personId"]},
  shopPurchaseRequests: {owners: ["personId"]},
  // CM-09 : un favori d'offre est à la seule personne (références seules) et suit aussi sa boutique.
  savedOffers: {owners: ["personId"], parents: ["shopId"]},
  commerceCatalogIndexes: {shared: true},
  commerceCatalogMappings: {shared: true},
  commerceCatalogHeads: {parents: ["shopId"]},
  commerceCatalogMediaAssets: {parents: ["headId"]},
  // CM-02 : décision de la liste des catégories sur une offre reflétée — contenu collectif de la boutique (références seules).
  commerceCatalogCategoryRulings: {parents: ["shopId"]},
  // P15 : politique collective ; offres reflétées = contenu de la boutique ; sujets,
  // pièces (blobs compris) et candidatures = données du seul candidat.
  commerceJobPolicies: {shared: true},
  commerceJobHeads: {parents: ["shopId"]},
  commerceApplicationSubjects: {owners: ["personId"]},
  commerceApplicationFiles: {owners: ["personId"]},
  commerceApplications: {owners: ["personId"]},
  commerceApplicationIntentFences: {owners: ["personId"]},
  // P14 : politique collective ; demandes de services et commandes signées = données du seul acheteur.
  commerceServicePolicies: {shared: true},
  commerceServiceRequests: {owners: ["personId"]},
  commerceServiceCommands: {owners: ["personId"]},
  commerceServiceFollowupNotices: {owners: ["personId"], parents: ["requestId"]},
  serviceClientIntentFences: {owners: ["personId"]},
  albums: {owners: ["ownerPersonId"]},
  albumItems: {owners: ["ownerPersonId"],parents: ["albumId"]},
  calls: {owners: ["createdByPersonId","calleePersonId"]},
  callParticipants: {parents: ["callId"]},
  callInvites: {parents: ["callId"]},
  callPreferences: {},
  voicemails: {owners: ["recipientPersonId","fromPersonId"],parents: ["callId"]},
  personPresence: {},
  liveSessions: {owners: ["hostPersonId"]},
  liveSessionCounters: {parents: ["sessionId"]},
  liveSpeakers: {parents: ["sessionId"]},
  // DL-02 : l'accord à l'enregistrement est à la personne qui l'a donné ; il part avec elle,
  // avec la session, et avec la rediffusion (purge de `live/recordingConsent.ts`).
  liveRecordingConsents: {owners: ["personId"], parents: ["sessionId"]},
  liveViewerGrants: {parents: ["sessionId"]},
  liveAntennaRequests: {parents: ["sessionId"]},
  liveAntennaInvitations: {owners: ["inviterPersonId","inviteePersonId"],parents: ["sessionId"]},
  liveBans: {owners: ["bannedPersonId"],parents: ["sessionId"]},
  liveDelegations: {parents: ["sessionId"]},
  liveInvitees: {parents: ["sessionId"]},
  liveChatMutes: {parents: ["sessionId"]},
  liveComments: {owners: ["authorPersonId"],parents: ["sessionId"]},
  liveReactions: {parents: ["sessionId"]},
  liveHostPresence: {parents: ["sessionId"]},
  postMarks: {parents: ["postId"]},
  mutes: {},
  contentReports: {shared: true},
  countryHubs: {shared: true},
  sponsorships: {owners: ["sponsorPersonId","sponsoredPersonId"]},
  consularAttestations: {},
  communityImports: {shared: true},
  memberPrivacy: {},
  sponsorshipCodes: {owners: ["personId"]},
  // Admissions fondatrices de DIASPORA.GA (EA-01) : la ligne appartient à la personne admise ; l'opérateur n'y est qu'une référence.
  foundingAdmissions: {owners: ["personId"]},
  // Catalogue des services DIASPORA.GA : contenu d'une PAGE, aucune référence personnelle stockée.
  serviceOffers: {shared: true},
  // Demandes DIASPORA.GA : au demandeur ; propositions et rendez-vous suivent leur demande
  // (le signataire auteur parle pour la page : référence anonymisée à son effacement).
  serviceRequests: {owners: ["requesterPersonId"]},
  // IM-06 : la prise de contact avec une page est au DEMANDEUR (sa conversation la suit) ; le réglage
  // d'accueil est un réglage de PAGE, sans référence personnelle (aucun signataire nommé n'est gardé).
  pageContacts: {owners: ["requesterPersonId"]},
  pageContactSettings: {shared: true},
  serviceProposals: {owners: [], parents: ["requestId"]},
  serviceBookings: {parents: ["requestId"]},
  // DG-016 : avis personnel, réponse au nom de la page ; les dépendances suivent
  // aussi la demande. L'auteur signataire d'une réponse reste une référence d'audit.
  serviceReviews: {owners: ["authorPersonId"], parents: ["requestId"]},
  // Un tableau vide empêche le repli sur la référence personnelle du signataire.
  serviceReviewReplies: {owners: [], parents: ["reviewId"]},
  // Adhésions d'associations DIASPORA.GA : une ligne par personne et par page, à la personne.
  associationMemberships: {owners: ["personId"]},
  // AS-09 suite (NP-14) : la sourdine des annonces d'une association est un réglage de la PERSONNE ;
  // la page n'en est pas propriétaire et ne la lit jamais. Exportée et effacée avec la personne.
  associationAnnouncementMutes: {owners: ["personId"]},
  // Vague H DIASPORA.GA (classement délégué par ANTSIA le 18/10/2026).
  // Entraide : question et réponse à leur auteur (comme une publication et ses commentaires) ;
  // la mission est un contenu de PAGE ; l'inscription bénévole est à la personne et suit sa mission.
  aidQuestions: {owners: ["authorPersonId"]},
  aidAnswers: {owners: ["authorPersonId"], parents: ["questionId"]},
  aidMissions: {shared: true},
  aidMissionSignups: {owners: ["personId"], parents: ["missionId"]},
  // Mentorat : profil et lignes d'annuaire au mentor ; la demande appartient aux DEUX parties
  // et suit le profil du mentor.
  mentorProfiles: {owners: ["personId"]},
  mentorListings: {owners: ["personId"], parents: ["mentorProfileId"]},
  mentoringRequests: {owners: ["menteePersonId", "mentorPersonId"], parents: ["mentorProfileId"]},
  // Mesure du pilote : agrégats anonymes du réseau, comme `countryHubs` (recalculés, jamais par personne).
  pilotMetricsDaily: {shared: true},
  // Talents et emploi DIASPORA.GA (DG-025) : l'offre est un contenu de PAGE ; la candidature et le
  // profil de talent sont à la personne (le signataire qui décide reste une référence anonymisée).
  jobOffers: {shared: true},
  jobApplications: {owners: ["candidatePersonId"]},
  talentProfiles: {owners: ["personId"]},
  // Kit d'arrivée DIASPORA.GA (DG-024 b) : une ressource PERSONNELLE est à son auteur (comme une
  // publication) ; portée par une page, elle reste à la page et ses références d'auteur, de révision
  // et de relecture sont anonymisées. Les relectures suivent leur ressource (le relecteur est une
  // référence d'audit) ; un signalement « périmée » est à son auteur et suit sa ressource.
  kitResources: {owners: ["authorPersonId"]},
  kitResourceReviews: {owners: [], parents: ["resourceId"]},
  kitOutdatedFlags: {owners: ["personId"], parents: ["resourceId"]},
  reports: {shared: true},
  moderationTeams: {shared: true},
  moderationTeamMembers: {owners: ["personId"]},
  sanctions: {owners: ["personId"]},
  appeals: {owners: ["personId"]},
  blockedTerms: {shared: true},
  moderationPolicies: {shared: true},
  moderationContentStates: {owners: ["ownerPersonId"],parents: ["targetId"]},
  moderationTransparency: {shared: true},
  // SU01h : une mesure sur ordre du juge est la preuve d'exécution de l'exploitant (comme un dossier de
  // modération) : la ligne demeure, ses références personnelles sont anonymisées à l'effacement, le texte
  // ordonné (correctif, étiquette) disparaît avec la personne visée ; la ligne levée est purgée au terme
  // de `JUDICIAL_MEASURE_RETENTION_MS` (90 j, à valider par le propriétaire et le juriste, A12). La
  // personne visée l'exporte sans la référence de l'ordonnance ni l'identité des opérateurs.
  judicialMeasures: {shared: true},
  notificationPreferences: {},
  pushSubscriptions: {},
  notificationDeliveryJobs: {parents: ["notificationId"]},
  notificationWeeklyUsage: {},
  notificationDigestReceipts: {},
  federationEmitters: {shared: true},
  federationCommerceProbes: {shared: true},
  federationAgentGrants: {owners: ["personId"]},
  federationInboxReceipts: {shared: true},
  federationDeadLetters: {shared: true},
  federationReplayAudit: {shared: true},
  mirrors: {shared: true},
  dataErasureJobs: {shared: true},
  dataErasureTargets: {shared: true},
  dataExports: {},
  dataErasureReceipts: {shared: true},
}
