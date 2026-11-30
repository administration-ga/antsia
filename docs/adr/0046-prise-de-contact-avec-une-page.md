# ADR-0046 : Écrire à une page de DIASPORA.GA passe par une prise de contact acceptée par l'équipe, nouvelle nature `diasporaPageContact` de la conversation contextuelle

- **Statut** : Accepté — accord du propriétaire du 30/11/2026 : « finalise la totalité des travaux de
  manière autonome sans mon intervention, et commit, push et déploie en ligne. Implémente l'ensemble des
  travaux. » Il couvre la décision 3 du plan 04 de DIASPORA.GA, appliquée telle que recommandée.
- **Date** : 2026-11-30
- **Applique** : la procédure fermée d'ajout d'une nature du contrat
  [CONVERSATION-CONTEXTUELLE-V1](../contrats/CONVERSATION-CONTEXTUELLE-V1.md) (§ 10.5), sous
  l'[ADR-0025](0025-conversation-contextuelle.md).

## Contexte

Sur la fiche d'une page de DIASPORA.GA, un membre doit pouvoir écrire à une association, une entreprise,
un média ou une page de communauté, sans coordonnée, et la page doit répondre d'une seule voix (issue
antsia#178, lots IM-06 du plan 04 et AS-07 du plan 07 de DIASPORA.GA). Jusqu'ici, seule la demande de
service ouvrait une conversation avec une page : une association sans offre publiée restait injoignable.

La messagerie personnelle ne s'ouvre pas aux inconnus (ADR-0019) ; le canal commercial P10 est réservé
aux boutiques (ADR-0021). La conversation contextuelle (ADR-0025) est faite pour ce cas : un OBJET déjà
accepté par son propre parcours l'ouvre et la ferme.

## Décision

Nous ajoutons une cinquième nature, `diasporaPageContact`, par la procédure fermée du § 10.5 :

1. **Domaine pur** (`@antsia/social-domain/contextualMessaging`) : la nature, sa colonne typée
   `pageContactId` vers la table `pageContacts`, son côté répondant « page » (voix de page).
2. **Objet de la tranche** `diaspora` (`convex/modules/diaspora/pageContacts.ts`) : page, demandeur,
   motif pris dans une liste fermée, premier message en texte seul ; états `requested`, `accepted`,
   `declined`, `closed` ; une seule prise de contact en cours par personne et par page ; consentement
   explicite à montrer son nom publié à l'équipe ; idempotence par clé et empreinte ; seaux
   `diaspora.pageContact.request` (renforcé pour un compte léger) et `diaspora.pageContact.respond`.
   Règles pures dans `@diaspora-ga/domain` (`page-contacts.ts`, `pageContactConversation`).
3. **Réglage de page** (`pageContactSettings`) : la page accueille les prises de contact sur le geste
   d'un administrateur vivant, fermé par défaut ; seule une page vérifiée ou officielle peut l'ouvrir
   (décision 3 du plan 04).
4. **Conversation** : elle s'ouvre à l'acceptation par l'équipe (`openContextualConversation`), en
   texte seul et sans appel ; chaque autre transition appelle `syncContextualConversation` (cliquet
   `contextual-hooks` étendu). Un refus se dit au demandeur par un motif fermé, sans nom de signataire.
5. **Registre** (`registry.ts`) : l'entrée de la nature, branchée sur le résolveur de la tranche
   (`DIASPORA_CONVERSATION_CONTEXTS.diasporaPageContact`) ; cliquet `contextual-registry` étendu.
6. **Politique fermée par défaut**, par réseau, comme les autres natures : l'ouverture reste un geste
   de console motivé et journalisé (`contextual.policy_set`). Ce changement n'ouvre rien en ligne.
7. **Données** : `pageContacts` appartient au demandeur (export par projection, sans clé ni empreinte) ;
   le fil le suit (parent `pageContactId`) ; `pageContactSettings` est un réglage de page, sans
   référence personnelle. Aucun signataire n'est gardé sur la prise de contact.
8. **Libellés** FR/EN de la nature, des rôles et de la politique en console.

## Conséquences

### Positives

- Toute page vérifiée ou officielle qui le choisit devient joignable sans coordonnée, et répond en voix
  de page, comme pour une demande de service.
- Aucune nouvelle famille de conversation : la nature réutilise le moteur contextuel (accès relu à
  chaque requête, garde des fichiers, modération des messages, export et effacement).

### Négatives

- Les avis neutres de la prise de contact elle-même (reçue, acceptée, déclinée) ne sont pas encore
  émis : ils demandent leurs genres dans la cloche, chantier voisin (porte unique `notifyPerson`). La
  conversation acceptée garde ses avis (`contextual_message`, `contextual_closed`).
- Le premier message n'a pas encore de nature de signalement propre ; il ne se lit que par l'équipe de
  la page, et la conversation qui suit est signalable message par message.

### Neutres

- Une page de communauté n'ouvre l'accueil qu'après vérification (revendication tranchée). La règle est
  pure (`pageContactsAllowedForTrust`) : l'élargir est une décision, pas un réglage.

## Alternatives considérées

### Option A — ouvrir la messagerie personnelle vers les signataires

Rejetée : contraire à l'ADR-0019 (pas de messagerie ouverte aux inconnus) et à la voix de page.

### Option B — passer par le canal commercial P10

Rejetée : réservé aux boutiques, lié à PRO.GA, interdit au vocabulaire de la mise en relation
DIASPORA.GA (accord D-G01 du 18/10/2026, § 11.1 du contrat).

## Références

- Issue antsia#178 ; DIASPORA.GA, plan 04 (lot IM-06, décision 3) et plan 07 (lot AS-07).
- Contrat CONVERSATION-CONTEXTUELLE-V1, § 3.1 et § 10.5.
