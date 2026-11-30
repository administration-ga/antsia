/**
 * Limitation de débit de TOUTES les écritures sociales (cahier EXF-AN-30,
 * EXT-AN-02 ; le socle n'en avait presque pas). Composant `@convex-dev/rate-limiter`,
 * un seau par type d'écriture, par personne. Les seaux « renforcés » s'appliquent
 * aux membres `declaree` sans badge fort (comptes légers), en plus du seau
 * ordinaire (PA5 les étend à toutes les mutations ; cliquet `rate-limited-writes`).
 */
import { engineErrorCode } from "@antsia/social-contracts/errors"
import { computePersonBadges } from "@antsia/social-domain/badges"
import { effectiveAccessStatus } from "@antsia/social-domain/membership"
import type { RestrictableFeature } from "@antsia/social-domain/judicialMeasures"
import { DAY, HOUR, MINUTE, type RateLimitConfig, RateLimiter } from "@convex-dev/rate-limiter"

import { components } from "../_generated/api"
import type { Doc, Id } from "../_generated/dataModel"
import type { MutationCtx } from "../_generated/server"
import { isFeatureRestricted } from "../modules/moderation/judicialHolds"
import { effectiveMembershipStatus } from "./access"
import { fail } from "./errors"

const RATE_LIMITS = {
  // Portes obligatoires des constructeurs : budgets par PERSONNE, jamais par
  // réseau. Les limites de métier ci-dessous restent plus fines. La porte
  // réseau laisse tenir plusieurs présences sans réduire leurs cadences.
  "social.write": { kind: "token bucket", rate: 1200, period: MINUTE, capacity: 600 },
  "social.write.reinforced": { kind: "token bucket", rate: 300, period: MINUTE, capacity: 150 },
  "person.write": { kind: "token bucket", rate: 1200, period: HOUR, capacity: 300 },
  "operator.write": { kind: "token bucket", rate: 6000, period: HOUR, capacity: 1500 },
  // ADR-0042 : porte obligatoire de `networkAdminMutation` (administrateur du réseau, depuis son
  // application d'administration), en plus de « social.write ». Valeur de départ.
  "network_admin.write": { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  "action.write": { kind: "token bucket", rate: 120, period: MINUTE, capacity: 30 },
  // Systèmes fédérés : clé issue du registre serveur émetteur/environnement,
  // distincte des budgets humains et impossible à recréer par le payload.
  "federation.receive": { kind: "token bucket", rate: 300, period: MINUTE, capacity: 60 },
  // Liaison volontaire PRO.GA : budgets personnels, effacés par la porte commune.
  "shop.link.begin": { kind: "token bucket", rate: 12, period: HOUR, capacity: 3 },
  "shop.link.complete": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "shop.link.revoke": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "catalog.configure": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "checkout.configure": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "checkout.prepare": { kind: "token bucket", rate: 20, period: HOUR, capacity: 3 },
  "checkout.control": { kind: "token bucket", rate: 120, period: HOUR, capacity: 12 },
  "checkout.intent.stop": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "payment.configure": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "payment.start": { kind: "token bucket", rate: 20, period: HOUR, capacity: 3 },
  "payment.control": { kind: "token bucket", rate: 120, period: HOUR, capacity: 12 },
  "payment.refund": { kind: "token bucket", rate: 10, period: HOUR, capacity: 2 },
  "purchase.control": { kind: "token bucket", rate: 120, period: HOUR, capacity: 12 },
  "purchase.action": { kind: "token bucket", rate: 30, period: HOUR, capacity: 5 },
  "catalog.reconcile": { kind: "token bucket", rate: 120, period: HOUR, capacity: 10 },
  "catalog.post.link": { kind: "token bucket", rate: 60, period: HOUR, capacity: 12 },
  // Authentification (clé : l'adresse ou le numéro normalisé, jamais l'IP seule)
  "auth.login": { kind: "token bucket", rate: 5, period: 15 * MINUTE, capacity: 5 },
  "auth.otp.send": { kind: "token bucket", rate: 3, period: 5 * MINUTE, capacity: 3 },
  // Porte des comptes de démonstration (CH-817, `modules/platform/demoGate.ts`). Demande, dans cet
  // ordre : adresse (refus visible, 429), liste, numéro (quart d'heure, jour), défis actifs, puis
  // commun ; vérification : adresse seule (429), chaque défi gardant ses cinq essais. Clés : la
  // portée (commun) ou une EMPREINTE HMAC (adresse, numéro), jamais une valeur en clair. Le commun
  // est le fusible de coût des envois WhatsApp, consommé APRÈS la liste et les seaux du numéro : des
  // numéros hors liste ne le vident pas (CH-817 E5, constats 5 et 11b). Plus de commun à la
  // vérification : des identifiants leurres le vidaient pour tous (constat 5c).
  "demoGate.request.ip": { kind: "token bucket", rate: 10, period: HOUR, capacity: 10 },
  "demoGate.request.phone": { kind: "token bucket", rate: 3, period: 15 * MINUTE, capacity: 3 },
  "demoGate.request.phone.daily": { kind: "token bucket", rate: 10, period: DAY, capacity: 10 },
  "demoGate.request.global": { kind: "token bucket", rate: 120, period: HOUR, capacity: 120 },
  "demoGate.verify.ip": { kind: "token bucket", rate: 20, period: 15 * MINUTE, capacity: 20 },
  // Fondations (PA2)
  "icomSms.pair": { kind: "token bucket", rate: 12, period: HOUR, capacity: 4 },
  "icomSms.send": { kind: "token bucket", rate: 60, period: HOUR, capacity: 10 },
  "icomSms.webhook": { kind: "token bucket", rate: 600, period: MINUTE, capacity: 300 },
  "person.ensure": { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  "person.bootstrap": { kind: "token bucket", rate: 1200, period: HOUR, capacity: 300 },
  "person.identity": { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  "person.profile": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // Thème du compte : choisi d'un clic, parcouru d'un thème à l'autre — budget propre,
  // pour ne pas épuiser celui des réglages et du profil.
  "person.theme": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "network.join": { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  "network.leave": { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  "person.facet": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "person.consent": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Contenus (PA3) — valeurs de départ, mesurées puis ajustées en PA10.
  "post.publish": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "post.publish.reinforced": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "story.publish.reinforced": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "album.publish.reinforced": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "page.publish.reinforced": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "comment.create.reinforced": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  // M3 (25/11/2026) : une publication porte jusqu'à dix photos, une URL de dépôt chacune — la rafale renforcée en couvre une pleine, plus deux essais.
  "upload.url.reinforced": { kind: "token bucket", rate: 20, period: HOUR, capacity: 12 },
  "message.send.reinforced": { kind: "token bucket", rate: 15, period: MINUTE, capacity: 8 },
  "connection.request.reinforced": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "group.invite.reinforced": { kind: "token bucket", rate: 20, period: HOUR, capacity: 6 },
  "groupThread.invite.reinforced": { kind: "token bucket", rate: 20, period: HOUR, capacity: 6 },
  "reaction.toggle": { kind: "token bucket", rate: 120, period: MINUTE, capacity: 30 },
  "comment.create": { kind: "token bucket", rate: 60, period: HOUR, capacity: 15 },
  "comment.edit": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "comment.remove": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "moderation.appeal": { kind: "token bucket", rate: 60, period: HOUR, capacity: 10 },
  "notification.unsubscribe": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "data.erasure.cancel": { kind: "token bucket", rate: 60, period: HOUR, capacity: 10 },
  "report.create": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "group.create": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "group.join": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "group.invite": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "group.moderate": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "group.manage": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "moderation.decide": { kind: "token bucket", rate: 300, period: HOUR, capacity: 60 },
  "upload.url": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Graphe (PA3 lot 4)
  "connection.request": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "connection.respond": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "connection.cancel": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "connection.block": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "follow.toggle": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "mark.toggle": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  "mute.toggle": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "post.edit": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "post.remove": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Cloche (PA3 lot 5)
  "notification.read": { kind: "token bucket", rate: 300, period: HOUR, capacity: 60 },
  "notification.readAll": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "notification.settings": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "notification.subscribe": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Messagerie (PA3 lot 10). Ouvrir un fil, y compris par un transfert vers un
  // identifiant, consomme « thread.open » : un seul budget, quel que soit le chemin.
  "thread.open": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "message.send": { kind: "token bucket", rate: 30, period: MINUTE, capacity: 15 },
  "message.read": { kind: "token bucket", rate: 120, period: MINUTE, capacity: 60 },
  "message.edit": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "message.react": { kind: "token bucket", rate: 120, period: MINUTE, capacity: 30 },
  "message.typing": { kind: "token bucket", rate: 60, period: MINUTE, capacity: 20 },
  "message.clearTyping": { kind: "token bucket", rate: 600, period: MINUTE, capacity: 120 },
  "message.forward": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // Conversations de groupe (PA3 lot 11) — les messages consomment les seaux « message.* ».
  "groupThread.create": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "groupThread.invite": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "groupThread.join": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "groupThread.manage": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Évènements (PA3 lot 12) — l'annonce consomme « post.publish ».
  "event.create": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "event.invite": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "event.respond": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "event.attendance": { kind: "token bucket", rate: 240, period: MINUTE, capacity: 30 },
  "event.manage": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // Stories (PA3 lot 12b).
  "story.publish": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "story.view": { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  "story.remove": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // Suggestions (PA3 lot 12c).
  "suggestion.dismiss": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  // Pages (PA3 lot 13). Créer une page et la revendiquer sont des gestes rares.
  "page.create": { kind: "token bucket", rate: 5, period: DAY, capacity: 3 },
  "page.follow": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "page.publish": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "page.manage": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "page.claim": { kind: "token bucket", rate: 5, period: DAY, capacity: 3 },
  // Albums (PA3 lot 14) : préparer est un geste fréquent, publier et supprimer le sont moins.
  "album.create": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "album.write": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  "album.publish": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "album.remove": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  // Appels (PA3 lot 15). Passer un appel — tête-à-tête, groupe ad hoc, depuis un
  // fil — consomme « call.place » : un seul budget, quel que soit le chemin.
  // Répondre (sonner, décrocher, refuser, parquer, reprendre) consomme
  // « call.respond ». Raccrocher a un seau très large : un départ refusé
  // laisserait un participant fantôme dans la salle.
  "call.place": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "call.invite": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "call.respond": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  "call.leave": { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  "call.settings": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "call.token": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "voicemail.leave": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "voicemail.read": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  // Présence : un battement toutes les 30 s par écran ouvert, quelques écrans au plus.
  "presence.heartbeat": { kind: "token bucket", rate: 8, period: MINUTE, capacity: 8 },
  // Direct (PA3 lot 16). Les quatre seaux du socle (`directComment`, `directReaction`,
  // `directAntennaRequest`, `directAntennaInvite`), valeurs reprises telles quelles, par
  // PERSONNE : changer de conférence ne remet pas le compteur à zéro. Une main déjà levée,
  // une invitation encore ouverte sont dédoublonnées AVANT le seau et ne consomment rien.
  // Le spectateur n'a pas de canal de données : « live.comment » est LA borne du chat ;
  // « live.reaction » borne la cadence des RAFALES (≤ 12 réactions chacune), pas des taps.
  "live.comment": { kind: "token bucket", rate: 10, period: MINUTE, capacity: 4 },
  "live.reaction": { kind: "token bucket", rate: 20, period: MINUTE, capacity: 6 },
  "live.antennaRequest": { kind: "token bucket", rate: 4, period: MINUTE, capacity: 2 },
  "live.antennaInvite": { kind: "token bucket", rate: 12, period: MINUTE, capacity: 4 },
  // Gestes du direct qui n'avaient AUCUN seau au socle (D14) — valeurs de départ prudentes,
  // mesurées puis ajustées en PA10. Créer une conférence est un geste rare ; ajouter un
  // invité fait sonner sa cloche pendant le live.
  "live.create": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "live.inviteesAdd": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // DL-02 — l'accord à l'enregistrement s'écrit UNE fois par direct et par personne (le rejeu
  // d'un accord existant ne consomme rien) : dix directs d'affilée, trente par heure au plus.
  "live.recordingConsent": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // Battements : un spectateur toutes les 30 s, l'hôte toutes les 15 s, quelques onglets au plus.
  "live.presence": { kind: "token bucket", rate: 8, period: MINUTE, capacity: 8 },
  "live.hostPresence": { kind: "token bucket", rate: 12, period: MINUTE, capacity: 12 },
  // Jeton de salle : une entrée, une reconnexion, un changement de rôle (promotion, retour au
  // public). Consommé par `live/access.authorizeToken` APRÈS la visibilité et AVANT le réveil
  // du serveur multimédia : un refus ne coûte rien, une boucle ne rallume pas la machine.
  "live.token": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "live.captions": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "live.manage": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  "live.stage": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  "live.moderate": { kind: "token bucket", rate: 300, period: HOUR, capacity: 60 },
  "live.respond": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  // Rendre une place / fermer son micro doit rester possible après beaucoup
  // d'interactions. Ces gestes ont un budget distinct et large.
  "live.leave": { kind: "token bucket", rate: 600, period: MINUTE, capacity: 120 },
  "live.end": { kind: "token bucket", rate: 600, period: MINUTE, capacity: 120 },
  "group.leave": { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  "post.unpin": { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  // Garde des fichiers : gestes humains (libération par un modérateur, relance par un opérateur).
  "file.moderate": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Console (PA7)
  "operator.network": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "operator.membership": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "operator.page": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // SU01h : mesures sur ordre du juge (ouvrir, confirmer, noter l'action au fond, lever) ; une ordonnance
  // peut viser plusieurs comptes ou contenus d'un coup. Valeur de départ.
  "operator.judicial": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Tranche DIASPORA.GA (`convex/modules/diaspora`, PD1). Entrer et régler sa
  // facette consomment « network.join » et « person.facet » : une personne n'a
  // qu'un budget, quel que soit le chemin. Les quotas MÉTIER (10 parrainages
  // par 30 jours glissants, 24 h entre deux demandes d'attestation) vivent dans
  // `@diaspora-ga/domain`, en plus de ces seaux.
  "diaspora.sponsor": { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  "diaspora.sponsor.revoke": { kind: "token bucket", rate: 20, period: HOUR, capacity: 10 },
  "diaspora.attestation.request": { kind: "token bucket", rate: 3, period: DAY, capacity: 1 },
  // Mise en relation DIASPORA.GA (services, demandes, rendez-vous, adhésions
  // d'associations), demandée par la session DIASPORA.GA le 18/10/2026. Les
  // quotas métier restent dans `@diaspora-ga/domain`, en plus de ces seaux.
  "diaspora.service.offer": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "diaspora.service.request": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "diaspora.service.request.reinforced": { kind: "token bucket", rate: 5, period: DAY, capacity: 2 },
  "diaspora.service.respond": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "diaspora.service.booking": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "diaspora.service.review": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "diaspora.association.membership": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "diaspora.association.manage": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  // IM-06 : prise de contact avec une page (premier message à une équipe) et gestes de l'équipe
  // (accepter, décliner, clore, régler l'accueil des prises de contact). Valeurs de départ,
  // mesurées au pilote ; « une seule en cours par personne et par page » reste une règle métier.
  "diaspora.pageContact.request": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "diaspora.pageContact.request.reinforced": { kind: "token bucket", rate: 3, period: DAY, capacity: 1 },
  "diaspora.pageContact.respond": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // AS-09 (antsia#179, décision 7 du plan 07 de DIASPORA.GA) : DEUX annonces aux adhérents par
  // semaine et par ASSOCIATION (clé : la page), quel que soit le responsable qui écrit.
  "diaspora.association.announce": { kind: "token bucket", rate: 2, period: 7 * DAY, capacity: 2 },
  // Vague H DIASPORA.GA (entraide, kit d'arrivée, mentorat, talents et emploi,
  // modération par pays), ajoutée par la session DIASPORA.GA sur délégation
  // d'ANTSIA le 18/10/2026. Valeurs de départ, mesurées au pilote.
  "diaspora.aid.post": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "diaspora.aid.post.reinforced": { kind: "token bucket", rate: 5, period: DAY, capacity: 2 },
  "diaspora.aid.answer": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "diaspora.aid.manage": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "diaspora.kit.write": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "diaspora.kit.review": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "diaspora.mentor.profile": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "diaspora.mentor.request": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "diaspora.mentor.request.reinforced": { kind: "token bucket", rate: 5, period: DAY, capacity: 2 },
  "diaspora.mentor.respond": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "diaspora.job.offer": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "diaspora.job.apply": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "diaspora.job.apply.reinforced": { kind: "token bucket", rate: 5, period: DAY, capacity: 2 },
  "diaspora.job.review": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "diaspora.talent.profile": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "diaspora.moderation.decide": { kind: "token bucket", rate: 300, period: HOUR, capacity: 60 },
  // Boutiques (P07, `convex/modules/shops`). Préparer une boutique est un geste
  // rare, doublé d'un quota MÉTIER (trois brouillons sans page par personne et
  // par réseau, `modules/shops/rules.ts`) ; éditer est fréquent ; demander ou
  // retirer la publication et régler la diffusion publique sont des gestes de
  // décision ; les décisions de l'équipe de la plateforme ont leur seau propre.
  // Les URL de dépôt du logo consomment « upload.url », comme toute image.
  // P10 : première prise de contact, paire et destination ont des budgets distincts.
  "commercial.request.member": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "commercial.request.pair": { kind: "token bucket", rate: 2, period: DAY, capacity: 1 },
  "commercial.request.shop": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "commercial.message": { kind: "token bucket", rate: 30, period: MINUTE, capacity: 10 },
  "commercial.team": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "commercial.manage": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "commercial.crm.submit": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "commercial.crm.retry": { kind: "token bucket", rate: 10, period: HOUR, capacity: 3 },
  "shop.create": { kind: "token bucket", rate: 5, period: DAY, capacity: 3 },
  "shop.edit": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "shop.publish": { kind: "token bucket", rate: 20, period: HOUR, capacity: 6 },
  "shop.decide": { kind: "token bucket", rate: 300, period: HOUR, capacity: 60 },
  // CM-09 : enregistrer, retirer ou nettoyer un favori d'offre — geste privé et réversible,
  // même cadence que les marques d'une publication (`mark.toggle`).
  "shop.offer.save": { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  // P15 : emploi. Candidater sollicite un employeur : budget journalier, renforcé
  // pour les comptes légers ; pièces, suivi et retrait ont leurs seaux ; la
  // politique d'un réseau reste une décision opérateur. Valeurs de départ.
  "shop.job.configure": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "shop.job.apply": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "shop.job.apply.reinforced": { kind: "token bucket", rate: 3, period: DAY, capacity: 1 },
  "shop.job.file": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "shop.job.track": { kind: "token bucket", rate: 60, period: HOUR, capacity: 10 },
  "shop.job.withdraw": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "shop.job.intent.stop": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  // P14 : services, devis et rendez-vous. Solliciter un professionnel (devis,
  // rendez-vous retenu, prestation commandée) a un budget journalier ; lire
  // créneaux et devis, changer ou annuler, consulter un résultat perdu ont
  // leurs seaux. La politique d'un réseau reste une décision opérateur.
  "shop.service.configure": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "shop.service.read": { kind: "token bucket", rate: 240, period: HOUR, capacity: 40 },
  "shop.service.request": { kind: "token bucket", rate: 20, period: DAY, capacity: 5 },
  "shop.service.book": { kind: "token bucket", rate: 12, period: DAY, capacity: 4 },
  "shop.service.order": { kind: "token bucket", rate: 12, period: DAY, capacity: 4 },
  "shop.service.accept": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  "shop.service.change": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "shop.service.status": { kind: "token bucket", rate: 120, period: HOUR, capacity: 20 },
  "shop.service.intent.stop": { kind: "token bucket", rate: 30, period: HOUR, capacity: 6 },
  // Conversations contextuelles (CC-2b, ADR-0025, D14) : valeurs de départ, mesurées au pilote.
  // Ouvrir à la demande d'une partie (le crochet de la tranche consomme le seau de son propre
  // geste) ; écrire par personne, avec son renforcé pour un compte léger ; écrire par FIL (clé : le
  // fil, consommée après la relecture du droit), pour qu'une équipe de vingt signataires ne
  // submerge pas un demandeur ; gérer (lecture marquée, clôture, accords, retrait, appel).
  "contextual.open": { kind: "token bucket", rate: 20, period: HOUR, capacity: 5 },
  "contextual.message": { kind: "token bucket", rate: 30, period: MINUTE, capacity: 10 },
  "contextual.message.reinforced": { kind: "token bucket", rate: 15, period: MINUTE, capacity: 5 },
  "contextual.thread": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "contextual.manage": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  // MP09 : participation volontaire ; proposer sollicite une personne distincte.
  "editorial.config.write": { kind: "token bucket", rate: 60, period: HOUR, capacity: 15 },
  "editorial.grant.write": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "editorial.article.write": { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  "editorial.publish.write": { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  "editorial.asset.write": { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  "professional.profile.write": { kind: "token bucket", rate: 60, period: HOUR, capacity: 15 },
  "professional.collaboration.propose": { kind: "token bucket", rate: 10, period: DAY, capacity: 3 },
  "professional.collaboration.propose.reinforced": { kind: "token bucket", rate: 3, period: DAY, capacity: 1 },
  "professional.collaboration.respond": { kind: "token bucket", rate: 60, period: HOUR, capacity: 15 },
  "professional.collaboration.cancel": { kind: "token bucket", rate: 60, period: HOUR, capacity: 15 },
} as const satisfies Record<string, RateLimitConfig>

export type RateLimitBucket = keyof typeof RATE_LIMITS & string

/** Les actions ne peuvent demander qu'un budget de leur surface, jamais une clé client. */
export const ACTION_WRITE_BUCKETS = ["call.token", "live.captions"] as const satisfies readonly RateLimitBucket[]
export type ActionWriteBucket = typeof ACTION_WRITE_BUCKETS[number]

const REINFORCED_BUCKETS = {
  "social.write": "social.write.reinforced",
  "post.publish": "post.publish.reinforced",
  "story.publish": "story.publish.reinforced",
  "album.publish": "album.publish.reinforced",
  "page.publish": "page.publish.reinforced",
  "comment.create": "comment.create.reinforced",
  "upload.url": "upload.url.reinforced",
  "message.send": "message.send.reinforced",
  "connection.request": "connection.request.reinforced",
  "group.invite": "group.invite.reinforced",
  "groupThread.invite": "groupThread.invite.reinforced",
  "diaspora.service.request": "diaspora.service.request.reinforced",
  "diaspora.pageContact.request": "diaspora.pageContact.request.reinforced",
  "diaspora.aid.post": "diaspora.aid.post.reinforced",
  "diaspora.mentor.request": "diaspora.mentor.request.reinforced",
  "diaspora.job.apply": "diaspora.job.apply.reinforced",
  "shop.job.apply": "shop.job.apply.reinforced",
  "contextual.message": "contextual.message.reinforced",
  "professional.collaboration.propose": "professional.collaboration.propose.reinforced",
} as const satisfies Partial<Record<RateLimitBucket, RateLimitBucket>>

type NetworkRateContext = {
  networkId?: Id<"networks">
  network?: Doc<"networks">
  membership?: Doc<"networkMemberships">
  rootNetwork?: Doc<"networks">
}

/**
 * Le statut et les badges de LA PERSONNE dont on consomme le budget. Un
 * cohôte invitant au nom de l'hôte ne prête pas son propre badge au seau.
 * Les mutations de personne sans réseau utilisent la racine ; elles ne
 * reçoivent aucune garde d'adhésion (onboarding, consentements, remèdes).
 */
async function isReinforcedMember(ctx: MutationCtx & NetworkRateContext, key: string): Promise<boolean> {
  const personId = ctx.db.normalizeId("persons", key)
  if (!personId) return false // auth : la clé est un sujet/contact, pas une personne sociale.
  const root = ctx.rootNetwork ?? await ctx.db.query("networks").withIndex("by_kind_and_status", (q) => q.eq("kind", "root").eq("status", "active")).unique()
  if (!root) return false
  const networkId = ctx.networkId ?? ctx.network?._id ?? root._id
  const membership = ctx.membership?.personId === personId && ctx.membership.networkId === networkId
    ? ctx.membership
    : await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", networkId).eq("personId", personId)).unique()
  const rootMembership = networkId === root._id ? membership : await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", root._id).eq("personId", personId)).unique()
  // Même statut temporel que l'admission : l'expiration agit immédiatement,
  // sans attendre que le cron restaure la ligne physique de l'adhésion.
  const status = effectiveAccessStatus({ networkStatus: effectiveMembershipStatus(membership), rootStatus: effectiveMembershipStatus(rootMembership), isRoot: networkId === root._id })
  if (status !== "declaree") return false
  // borné : quatre fournisseurs, un lien par personne/fournisseur ; lecture défensive à seize.
  const links = await ctx.db.query("identityLinks").withIndex("by_person_and_provider", (q) => q.eq("personId", personId)).take(16)
  return computePersonBadges(links).every((badge) => badge === "community")
}

export const rateLimiter = new RateLimiter(components.rateLimiter, RATE_LIMITS)

/** Suppression effective des clés personnelles du composant lors de l'effacement. */
export async function erasePersonalRateLimits(ctx: MutationCtx, personId: string, authUserId: string, contacts: readonly string[]): Promise<void> {
  for (const name of Object.keys(RATE_LIMITS) as RateLimitBucket[]) {
    // Seaux sans clé personnelle : émetteurs fédérés ; porte de démonstration (portée ou empreinte HMAC, CH-817) ;
    // annonces d'une association (AS-09 : clé = la page, budget de l'association et non de la personne).
    if (name === "federation.receive" || name.startsWith("demoGate.") || name === "diaspora.association.announce") continue
    const keys = name.startsWith("auth.") ? contacts : name === "person.bootstrap" ? [authUserId] : [personId]
    for (const key of keys) await rateLimiter.reset(ctx, name, { key })
  }
}

/**
 * Consomme un jeton du seau pour la clé donnée (la personne, le plus souvent) ;
 * `rateLimited` (avec le délai) au-delà du seuil.
 */
/**
 * SU01h (art. 44) : les seaux qu'une restriction de fonction sur ordre du juge coupe, par fonction du
 * registre fermé (`RESTRICTABLE_FEATURES`). Chaque écriture de ces surfaces consomme déjà son seau
 * (cliquet `rate-limited-writes`) : la coupure se lit donc ici, avant tout jeton consommé.
 */
const JUDICIAL_FEATURE_BUCKETS = {
  publish: ["post.publish", "page.publish"],
  comment: ["comment.create", "live.comment"],
  forward: ["message.forward"],
  live: ["live.create"],
  stories: ["story.publish"],
  media_upload: ["upload.url"],
} as const satisfies Record<RestrictableFeature, readonly RateLimitBucket[]>
const JUDICIAL_FEATURE_OF_BUCKET: ReadonlyMap<string, RestrictableFeature> = new Map(
  (Object.entries(JUDICIAL_FEATURE_BUCKETS) as [RestrictableFeature, readonly RateLimitBucket[]][]).flatMap(([feature, buckets]) => buckets.map((bucket) => [bucket, feature] as const)),
)

/** La racine d'une restriction : celle du contexte s'il la porte, sinon UNE lecture bornée, pour ces seaux seulement. */
async function judicialRootId(ctx: MutationCtx & NetworkRateContext): Promise<Id<"networks"> | undefined> {
  if (ctx.rootNetwork) return ctx.rootNetwork._id
  if (ctx.network?.kind === "root") return ctx.network._id
  return (await ctx.db.query("networks").withIndex("by_kind_and_status", (q) => q.eq("kind", "root").eq("status", "active")).first())?._id
}

/** La fonction du registre fermé que ce seau porte, ou `undefined`. */
export function judicialFeatureOfBucket(bucket: RateLimitBucket): RestrictableFeature | undefined {
  return JUDICIAL_FEATURE_OF_BUCKET.get(bucket)
}

export async function enforceRateLimit(ctx: MutationCtx & NetworkRateContext, bucket: RateLimitBucket, key: string): Promise<void> {
  const feature = judicialFeatureOfBucket(bucket)
  if (feature && await isFeatureRestricted(ctx, feature, ctx.networkId ?? ctx.network?._id, await judicialRootId(ctx))) fail("policyRefused")
  const reinforced = Object.prototype.hasOwnProperty.call(REINFORCED_BUCKETS, bucket)
    ? REINFORCED_BUCKETS[bucket as keyof typeof REINFORCED_BUCKETS]
    : undefined
  if (reinforced && await isReinforcedMember(ctx, key)) {
    const strengthened = await rateLimiter.limit(ctx, reinforced, { key })
    if (!strengthened.ok) fail("rateLimited", { retryAfterMs: strengthened.retryAfter })
  }
  const result = await rateLimiter.limit(ctx, bucket, { key })
  if (!result.ok) fail("rateLimited", { retryAfterMs: result.retryAfter })
}

/** Les seaux d'un BATTEMENT : la présence des appels, le bail des spectateurs et celui de l'hôte du direct. */
export type BeatBucket = "presence.heartbeat" | "live.presence" | "live.hostPresence"

/**
 * Le seau d'un BATTEMENT, consommé SANS lever : `false` au-delà du seuil (le
 * battement est alors refusé comme les autres, sans écrire), `true` sinon.
 * Toute autre erreur remonte telle quelle.
 *
 * ⚠️ `enforceRateLimit` LÈVE (`rateLimited`), et un battement du socle ne
 * levait jamais : c'est ici, et nulle part ailleurs, que ce refus devient une
 * valeur. Un battement est un bruit de fond : le client Convex inscrit en
 * console TOUT refus d'une mutation, même avalé par l'écran, et plusieurs
 * onglets ouverts sur le même compte, ou des pages rechargées coup sur coup,
 * vident le seau sans faute de personne (constaté le 24/11/2026 sur la
 * présence des appels). Les refus du CONSTRUCTEUR (sans session, hors du
 * réseau, suspendu) lèvent toujours, comme partout dans le moteur.
 */
export async function beatWithinRateLimit(ctx: MutationCtx & NetworkRateContext, bucket: BeatBucket, personId: Id<"persons">): Promise<boolean> {
  try {
    await enforceRateLimit(ctx, bucket, personId)
    return true
  } catch (error) {
    if (engineErrorCode(error) === "rateLimited") return false
    throw error
  }
}
