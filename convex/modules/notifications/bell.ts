// Dupliqué de socle/convex/modules/reseauPersonnel/notifications.ts (l. 255-499) @ ad2e7fdc2 — adaptations : personnes et réseaux (la cloche d'un réseau) ; `myNotifications` à curseur temporel (qui LEVAIT à égalité de date, D18) non recopiée, la pagination native `paginateNotifications` la remplace ; `unreadCount` rend sa lacune (`capped`, D19) ; `markAllRead` lit l'index jusqu'à la date du clic au lieu d'un `.filter()` ; sujet rendu en `{ kind, id }` avec l'état VIVANT d'une demande de relation et d'une analyse de fichier ; acteur par le mini-profil publié (badges compris) ; la PAGE d'un `page_post` par sa carte publique relue (nom, badge calculé — lot F2) ; débit sur les marquages ; filtre « non lues » servi par l'index des non-lues (`unreadOnly`, NP-04, issue #149) ; IC-09 : destination typée (`personalThread`) des avis `personal_message`, qui quittent la liste et le décompte quand leur fil ne se lit plus.
/**
 * La cloche d'un réseau, côté lecteur : lister, compter, marquer lu.
 *
 * Le DTO ne porte AUCUN corps de contenu : ouvrir le sujet le relit avec sa
 * garde. L'acteur vient du profil PUBLIÉ. Une ligne d'autrui ou inventée rend
 * le même refus : décliner apprendrait qu'un événement a eu lieu entre deux tiers.
 */
import { type ConnectionInviteState, pendingStateOf } from "@antsia/social-domain/connectionState"
import type { FileScanStatus } from "@antsia/social-domain/filePolicy"
import { isAssociationEventNoticeKind, isPageGovernanceNoticeKind, NOTIFICATION_UNREAD_CAP, type NotificationKind, type NotificationResolution, type NotificationSubject } from "@antsia/social-domain/notifications"
import { type CommerceNotificationKind, isCommerceNotificationKind } from "@antsia/social-domain/commerceNotifications"
import { isContextualNotificationKind } from "@antsia/social-domain/contextualMessaging"
import type { NotificationOpenTarget } from "@antsia/social-domain/notificationOpenTarget"
import type { PageTeamRole } from "@antsia/social-domain/pages"
import { paginationOptsValidator, type PaginationResult } from "convex/server"
import { v } from "convex/values"

import { internal } from "../../_generated/api"
import type { Doc, Id } from "../../_generated/dataModel"
import { internalMutation, type MutationCtx, type QueryCtx } from "../../_generated/server"
import { notFound } from "../../lib/errors"
import { networkMutation, networkQuery } from "../../lib/functions"
import { enforceRateLimit } from "../../lib/rateLimit"
import { miniProfileCache, type PersonMiniProfile } from "../people/miniProfile"
import { pageCardCache } from "../pages/access"
import { pageRoleNoticeRole } from "../pages/governanceNoticeAccess"
import { associationAnnouncementView } from "../diaspora/associationAnnouncements"
import type { PageCard } from "../pages/validators"
import { serviceNoticeView, type ServiceNoticeDto } from "../diaspora/serviceNotifications"
import { communityNoticeView, type CommunityNoticeDto } from "../diaspora/communityNotifications"
import { subjectOf, subjectRefOf } from "./notify"
import { isReporterNoticeKind, moderationNoticeWithdrawn, notificationStillVisible } from "./policy"
import { type DiasporaCommunityNotificationKind, type DiasporaServiceNotificationKind, isDiasporaCommunityNotificationKind, isDiasporaServiceNotificationKind } from "./tables"
import { moderationDecisionPage, notificationOpenTargetOf } from "./targets"

/** Marquage par lots bornés, poursuivi par continuation interne. */
const MARK_READ_BATCH = 200

export type NotificationDto = {
  notificationId: Id<"notifications">
  kind: NotificationKind | DiasporaServiceNotificationKind | DiasporaCommunityNotificationKind | CommerceNotificationKind
  /** Où aller au clic. Le contenu sera relu AVEC SA GARDE là-bas. */
  subject: NotificationSubject | null
  createdAt: number
  readAt: number | null
  /** Ce que l'invitation est DEVENUE, posé par le serveur ; `null` : rien de tranché. */
  resolution: { kind: NotificationResolution; at: number } | null
  /** `connection_request` : l'état VIVANT de la demande, relu à l'instant. */
  inviteState: ConnectionInviteState | null
  /** `file_withheld` : le statut VIVANT de l'analyse (une libération l'a peut-être levé). */
  fileScanStatus: FileScanStatus | null
  /** `null` pour un avis du système. */
  actor: Pick<PersonMiniProfile, "personId" | "displayName" | "handle" | "avatarUrl" | "badges"> | null
  /**
   * `page_post` : la PAGE qui a publié — sa carte publique (nom, logo, badge CALCULÉ), relue à
   * l'instant ; `null` pour tout autre genre, ou quand la page n'est plus active. Sans elle, la
   * ligne ne dirait pas QUI publie — et c'est là qu'une page usurpant le nom d'une institution
   * tromperait. Rien n'est stocké : la carte est déjà publique.
   * P14B : `moderation_decision` d'un dossier SANS propriétaire personnel — la carte de la page
   * qui porte le contenu, seulement si le lecteur en est signataire VIVANT maintenant (ni motif,
   * ni contenu, ni modérateur) ; sinon `null`, comme avant.
   * AS-10 : `page_role_changed` — la carte de la page de l'équipe, seulement tant que le lecteur
   * en est membre (son rôle actuel se relit, `pageRole`) ; sinon `null`.
   * AS-09 : `association_announcement` — la carte de l'association qui annonce, seulement tant que
   * le lecteur est adhérent vivant de son groupe et lit l'annonce ; sinon `null`.
   */
  page: PageCard | null
  /**
   * AS-10 (antsia#184), `page_role_changed` seulement : le rôle ACTUEL du lecteur dans l'équipe de la
   * page, relu à l'instant (la ligne dit le dernier changement) ; `null` quand il n'y est plus.
   */
  pageRole?: PageTeamRole | null
  /**
   * Avis d'un événement de page (rappel ; EV-03 : annulation, place confirmée) : l'événement et
   * l'adresse de sa page, de quoi ouvrir la fiche ; présent pour ces genres seulement. Aucun titre,
   * lieu, date ni motif.
   */
  associationEvent?: { eventId: Id<"events">; pageHandle: string } | null
  /**
   * Tranche `diaspora` (mise en relation) : à qui parle l'avis et ce qu'il désigne —
   * la demande ou la page, relues avec les droits du lecteur ; `null` si elles ne se
   * lisent plus. Aucun besoin, montant, créneau ni nom.
   */
  serviceNotice?: ServiceNoticeDto | null
  /**
   * Tranche `diaspora` (vie communautaire) : à qui parle l'avis et ce qu'il ouvre — l'objet et la
   * page, relus avec les droits du lecteur ; `null` s'ils ne se lisent plus. Aucun contenu.
   */
  communityNotice?: CommunityNoticeDto | null
  /**
   * P14B : la destination TYPÉE relue à l'instant (avis commerce P14/P15, décision de
   * modération ; NP-04 : la fiche du groupe d'une invitation) ; références opaques seules,
   * l'écran compose l'adresse sur SES routes.
   * Absente pour les autres genres ; `null` : aucune destination servie.
   */
  target?: NotificationOpenTarget | null
}

type DtoCaches = { profileOf: ReturnType<typeof miniProfileCache>; pageOf: ReturnType<typeof pageCardCache> }

/** La page d'une publication annoncée par `page_post` (`null` : publication disparue, ou sans page). */
async function pageOfPost(ctx: Pick<QueryCtx, "db">, postId: Id<"posts">, pageOf: DtoCaches["pageOf"]): Promise<PageCard | null> {
  const post = await ctx.db.get(postId)
  return post?.pageId ? await pageOf(post.pageId) : null
}

async function toDto(ctx: Pick<QueryCtx, "db" | "storage">, me: Id<"persons">, row: Doc<"notifications">, { profileOf, pageOf }: DtoCaches): Promise<NotificationDto> {
  const actor = row.actorPersonId ? await profileOf(row.actorPersonId) : null
  // P14B : la page d'un dossier de modération sans propriétaire personnel, pour son signataire VIVANT seulement.
  const decisionPage = row.kind === "moderation_decision" ? await moderationDecisionPage(ctx, row) : null
  // AS-10 : le rôle actuel du lecteur dans l'équipe ; la carte de la page n'est dite que tant qu'il y est.
  const pageRole = row.kind === "page_role_changed" ? await pageRoleNoticeRole(ctx, row) : null
  const rolePageId = pageRole !== null && row.subjectPageId !== undefined ? row.subjectPageId : null
  // AS-09 : l'annonce d'une association — sa carte et son groupe, relus pour le lecteur.
  const announcement = row.kind === "association_announcement" ? await associationAnnouncementView(ctx, row) : null
  const page = row.kind === "page_post" && row.subjectPostId ? await pageOfPost(ctx, row.subjectPostId, pageOf) : decisionPage ? await pageOf(decisionPage._id) : rolePageId !== null ? await pageOf(rolePageId) : announcement ? announcement.page : null
  const inviteState = row.kind === "connection_request" && row.subjectConnectionId ? pendingStateOf(await ctx.db.get(row.subjectConnectionId), me) : null
  const scan = row.kind === "file_withheld" && row.subjectFileScanId ? await ctx.db.get(row.subjectFileScanId) : null
  const event = isAssociationEventNoticeKind(row.kind) && row.subjectEventId ? await ctx.db.get(row.subjectEventId) : null
  const eventPage = event?.organizerPageId ? await ctx.db.get(event.organizerPageId) : null
  return {
    notificationId: row._id,
    kind: row.kind,
    subject: subjectOf(subjectRefOf(row)),
    createdAt: row.createdAt,
    readAt: row.readAt ?? null,
    resolution: row.resolution !== undefined && row.resolvedAt !== undefined ? { kind: row.resolution, at: row.resolvedAt } : null,
    inviteState,
    fileScanStatus: scan?.status ?? null,
    actor: actor ? { personId: actor.personId, displayName: actor.displayName, handle: actor.handle, avatarUrl: actor.avatarUrl, badges: actor.badges } : null,
    page,
    ...(isAssociationEventNoticeKind(row.kind) ? { associationEvent: event && eventPage ? { eventId: event._id, pageHandle: eventPage.handle } : null } : {}),
    ...(row.kind === "page_role_changed" ? { pageRole } : {}),
    ...(isDiasporaServiceNotificationKind(row.kind) ? { serviceNotice: await serviceNoticeView(ctx, row) } : {}),
    ...(isDiasporaCommunityNotificationKind(row.kind) ? { communityNotice: await communityNoticeView(ctx, row) } : {}),
    // P14B : destination typée relue (avis commerce, décision de modération) ; SU01d : avis au déclarant ;
    // PG-01 : la page d'un avis de gouvernance (invitation à signer, revendication tranchée) ;
    // NP-04 : la fiche du groupe d'une invitation ; IC-09 : la conversation à deux d'un message.
    ...(row.kind === "association_announcement" ? { target: announcement?.target ?? null } : {}),
    ...(isCommerceNotificationKind(row.kind) || row.kind === "moderation_decision" || isReporterNoticeKind(row.kind) || isContextualNotificationKind(row.kind) || isPageGovernanceNoticeKind(row.kind) || row.kind === "page_role_changed" || row.kind === "thematic_group_invite" || row.kind === "personal_message" ? { target: await notificationOpenTargetOf(ctx, row) } : {}),
  }
}

/**
 * MES notifications dans le réseau, du plus récent au plus ancien — curseur NATIF (aucune ligne sautée).
 * NP-04 (issue #149) : `unreadOnly` ne sert que les non-lues, par l'index des non-lues (le filtre a
 * lieu dans la base, pas sur la page déjà chargée). Un curseur appartient à SON filtre : changer de
 * filtre repart du début (`cursor: null`).
 */
export const paginateNotifications = networkQuery({
  args: { paginationOpts: paginationOptsValidator, unreadOnly: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<PaginationResult<NotificationDto>> => {
    const mine = ctx.db.query("notifications")
    const rows = args.unreadOnly === true
      ? mine.withIndex("by_network_recipient_readAt_createdAt", (q) => q.eq("networkId", ctx.networkId).eq("recipientPersonId", ctx.person._id).eq("readAt", undefined))
      : mine.withIndex("by_network_recipient_createdAt", (q) => q.eq("networkId", ctx.networkId).eq("recipientPersonId", ctx.person._id))
    const result = await rows.order("desc").paginate(args.paginationOpts)
    const caches: DtoCaches = { profileOf: miniProfileCache(ctx), pageOf: pageCardCache(ctx) }
    const page: NotificationDto[] = []
    for (const row of result.page) {
      // Un avis d'événement de page (rappel, annulation, place confirmée) devenu illisible ne se présente plus.
      if (isAssociationEventNoticeKind(row.kind) && !(await notificationStillVisible(ctx, row))) continue
      // Un avis de mise en relation devenu illisible (rôle retiré, sortie, suspension) ne se présente plus.
      if (isDiasporaServiceNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) continue
      // De même pour un avis communautaire dont l'objet ne se lit plus.
      if (isDiasporaCommunityNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) continue
      // P14B : un avis commerce dont l'objet ne se lit plus (mandat retiré, demande purgée, effacement) ne se présente plus.
      if (isCommerceNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) continue
      // CC-2b : un avis contextuel dont le fil ne se lit plus (rôle retiré, sortie, blocage, fil purgé) ne se présente plus.
      if (isContextualNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) continue
      // IC-09 : un message à deux dont le fil ne se lit plus (blocage, fil fermé, expéditeur effacé) ne se présente plus.
      if (row.kind === "personal_message" && !(await notificationStillVisible(ctx, row))) continue
      // MD-07 : un avis de décision dont le dossier ne se montre plus à son auteur (classement annoncé avant le correctif) ne se présente plus.
      if (await moderationNoticeWithdrawn(ctx, row)) continue
      page.push(await toDto(ctx, ctx.person._id, row, caches))
    }
    return { ...result, page }
  },
})

/**
 * Combien de non-lues — BORNÉ : la cloche dit « 99+ » au-delà, et `capped` le
 * signale (D19) ; compter l'exact serait payer un balayage pour un chiffre tronqué.
 */
export const unreadCount = networkQuery({
  args: {},
  returns: v.object({ count: v.number(), capped: v.boolean(), truncated: v.optional(v.boolean()) }),
  handler: async (ctx) => {
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_network_recipient_readAt_createdAt", (q) => q.eq("networkId", ctx.networkId).eq("recipientPersonId", ctx.person._id).eq("readAt", undefined))
      .take(NOTIFICATION_UNREAD_CAP + 1)
    let visible = 0
    for (const row of unread) if (!isAssociationEventNoticeKind(row.kind) || await notificationStillVisible(ctx, row)) visible += 1
    // Les avis de mise en relation, comptés ci-dessus, sortent du décompte quand ils ne se lisent plus.
    for (const row of unread) if (isDiasporaServiceNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) visible -= 1
    // De même pour les avis communautaires.
    for (const row of unread) if (isDiasporaCommunityNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) visible -= 1
    // P14B : de même pour les avis commerce dont l'objet ne se lit plus.
    for (const row of unread) if (isCommerceNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) visible -= 1
    // CC-2b : de même pour les avis contextuels dont le fil ne se lit plus.
    for (const row of unread) if (isContextualNotificationKind(row.kind) && !(await notificationStillVisible(ctx, row))) visible -= 1
    // IC-09 : de même pour les messages à deux dont le fil ne se lit plus.
    for (const row of unread) if (row.kind === "personal_message" && !(await notificationStillVisible(ctx, row))) visible -= 1
    // MD-07 : de même pour un avis de décision dont le dossier ne se montre plus à son auteur.
    for (const row of unread) if (await moderationNoticeWithdrawn(ctx, row)) visible -= 1
    return { count: Math.min(visible, NOTIFICATION_UNREAD_CAP), capped: visible > NOTIFICATION_UNREAD_CAP,
      ...(visible !== unread.length && unread.length > NOTIFICATION_UNREAD_CAP ? { truncated: true } : {}) }
  },
})

/** Marquer UNE notification lue — destinataire seul, refus indistinct ; monotone (déjà lue : rien). */
export const markRead = networkMutation({
  minStatus: "en_attente",
  args: { notificationId: v.id("notifications") },
  returns: v.object({ read: v.literal(true) }),
  handler: async (ctx, { notificationId }) => {
    await enforceRateLimit(ctx, "notification.read", ctx.person._id)
    const row = await ctx.db.get(notificationId)
    if (!row || row.networkId !== ctx.networkId || row.recipientPersonId !== ctx.person._id) return notFound()
    if (row.readAt === undefined) await ctx.db.patch(row._id, { readAt: Date.now() })
    return { read: true as const }
  },
})

async function markAllReadBatch(ctx: MutationCtx, networkId: Id<"networks">, recipientPersonId: Id<"persons">, startedAt: number): Promise<{ marked: number; pending: boolean }> {
  // Instantané du clic : une notification arrivée après ne devient pas lue à l'insu de la personne.
  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_network_recipient_readAt_createdAt", (q) =>
      q.eq("networkId", networkId).eq("recipientPersonId", recipientPersonId).eq("readAt", undefined).lte("createdAt", startedAt),
    )
    .take(MARK_READ_BATCH)
  for (const row of unread) await ctx.db.patch(row._id, { readAt: startedAt })
  const pending = unread.length === MARK_READ_BATCH
  if (pending) await ctx.scheduler.runAfter(0, internal.modules.notifications.bell.continueMarkAllRead, { networkId, recipientPersonId, startedAt })
  return { marked: unread.length, pending }
}

/** Continuation interne : idempotente, bornée, liée au destinataire initial. */
export const continueMarkAllRead = internalMutation({
  args: { networkId: v.id("networks"), recipientPersonId: v.id("persons"), startedAt: v.number() },
  returns: v.object({ marked: v.number(), pending: v.boolean() }),
  handler: async (ctx, args) => await markAllReadBatch(ctx, args.networkId, args.recipientPersonId, args.startedAt),
})

/** Tout marquer lu dans le réseau — un clic lance tous les lots nécessaires. Lire n'est pas décider : rien n'est résolu. */
export const markAllRead = networkMutation({
  minStatus: "en_attente",
  args: {},
  returns: v.object({ marked: v.number(), pending: v.boolean() }),
  handler: async (ctx) => {
    await enforceRateLimit(ctx, "notification.readAll", ctx.person._id)
    return await markAllReadBatch(ctx, ctx.networkId, ctx.person._id, Date.now())
  },
})
