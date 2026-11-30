/**
 * AS-09 (antsia#179) — l'ANNONCE d'une association à ses adhérents : le bureau écrit une fois,
 * dans le groupe de l'association, et chaque adhérent ENTRÉ dans le groupe en est prévenu.
 *
 *  · la porte, `announceToMembers`, est réservée aux RESPONSABLES vivants de la page (ses
 *    signataires : administrateurs et éditeurs, jamais un modérateur), membres vivants du groupe ;
 *    elle publie dans le groupe (texte seul, mêmes règles qu'une publication du groupe) puis
 *    prévient les adhérents par lots bornés (`enqueueFanout`, source `associationGroupMembers`) ;
 *  · écriture bornée dans cet ordre : adhésion au réseau (constructeur), éligibilité (groupe vivant,
 *    responsable vivant), débit (`post.publish` de la personne, puis `diaspora.association.announce`
 *    de l'ASSOCIATION : deux annonces par semaine au plus — décision 7 du plan 07), droit ;
 *  · une annonce que la relecture retient (`pending_review`) est publiée sans prévenir personne ;
 *  · l'avis `association_announcement` est un avis du SYSTÈME : sans acteur, sans titre ni contenu ;
 *    son sujet est la publication, relue avec sa garde à l'écriture, avant tout transport et à
 *    l'ouverture (adhérent vivant du groupe, lecture de la publication, jamais son auteur). Un
 *    abonné de la page qui n'est pas entré dans le groupe n'est jamais prévenu.
 */
import { assertPostContent, assertPostReach } from "@antsia/social-domain/content"
import type { NotificationOpenTarget } from "@antsia/social-domain/notificationOpenTarget"
import { v } from "convex/values"

import type { Doc, Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { effectiveMembershipStatus, isActiveMember } from "../../lib/access"
import { checked, notFound } from "../../lib/errors"
import { networkMutation, networkQuery } from "../../lib/functions"
import { enforceRateLimit } from "../../lib/rateLimit"
import { enqueueFanout } from "../notifications/fanout"
import { liveSignatoryRole, pageCardOf } from "../pages/access"
import type { PageCard } from "../pages/validators"
import { canSeePostDoc } from "../posts/access"
import { ownPostModerationValidator, writtenPostModeration } from "../posts/authorModeration"
import { assertPostPlacement, placementOf } from "../posts/placement"
import { writePost } from "../posts/postWrite"
import { associationGroupPageOrNull, isActiveThematicGroup, isThematicGroupRemovedByModeration, liveThematicGroupMembership, requireLiveThematicGroupMembership } from "../thematicGroups/access"
import { assertDiasporaNetwork } from "./facts"

type ReadCtx = Pick<QueryCtx, "db">

/** Une clé d'idempotence d'annonce : non vide, bornée (celle du composeur du groupe). */
const IDEMPOTENCY_KEY_MAX = 200

/**
 * La page d'association d'un groupe ACTIF (ni fermé, ni archivé, ni retiré par la modération), si
 * la personne en est RESPONSABLE vivante : signataire vivant de la page (`liveSignatoryRole`,
 * jamais un modérateur) ET membre vivant du groupe. `null` sinon — refus indistinct.
 */
async function announcingPageOrNull(ctx: ReadCtx, networkId: Id<"networks">, group: Doc<"thematicGroups">, personId: Id<"persons">): Promise<Doc<"pages"> | null> {
  if (group.networkId !== networkId || group.associationPageId === undefined || !isActiveThematicGroup(group) || (await isThematicGroupRemovedByModeration(ctx, group._id))) return null
  const page = await associationGroupPageOrNull(ctx, networkId, group.associationPageId, personId)
  if (!page || (await liveSignatoryRole(ctx, page, personId)) === null) return null
  return (await liveThematicGroupMembership(ctx, group._id, personId)) === null ? null : page
}

/** Le lecteur peut-il annoncer aux adhérents de ce groupe ? (mêmes gardes que la porte ; aucun quota révélé) */
export const announcementStanding = networkQuery({
  feature: "groupsAndEvents",
  minStatus: "en_attente",
  args: { groupId: v.id("thematicGroups") },
  returns: v.object({ canAnnounce: v.boolean() }),
  handler: async (ctx, { groupId }) => {
    assertDiasporaNetwork(ctx.network)
    const group = await ctx.db.get(groupId)
    const status = effectiveMembershipStatus(ctx.membership)
    const canWrite = status === "declaree" || status === "verifiee"
    return { canAnnounce: canWrite && group !== null && (await announcingPageOrNull(ctx, ctx.networkId, group, ctx.person._id)) !== null }
  },
})

/**
 * Publier une annonce dans le groupe de l'association, puis prévenir ses adhérents. Rejouer la
 * même clé rend l'annonce existante, sans rien publier ni prévenir de nouveau (la diffusion du
 * premier geste a déjà eu lieu). `announced` : les adhérents sont prévenus (annonce publiée) ;
 * `false` quand la relecture la retient.
 */
export const announceToMembers = networkMutation({
  feature: "groupsAndEvents",
  minStatus: "declaree",
  args: { groupId: v.id("thematicGroups"), body: v.string(), idempotencyKey: v.string() },
  returns: v.object({ postId: v.id("posts"), created: v.boolean(), moderation: ownPostModerationValidator, announced: v.boolean() }),
  handler: async (ctx, args) => {
    assertDiasporaNetwork(ctx.network)
    // Débit de la personne d'abord (comme toute publication), puis l'éligibilité, puis celui de l'association.
    await enforceRateLimit(ctx, "post.publish", ctx.person._id)
    const idempotencyKey = args.idempotencyKey.trim()
    if (idempotencyKey.length === 0 || idempotencyKey.length > IDEMPOTENCY_KEY_MAX) return notFound()
    const { group } = await requireLiveThematicGroupMembership(ctx, ctx.networkId, args.groupId, ctx.person._id)
    const page = await announcingPageOrNull(ctx, ctx.networkId, group, ctx.person._id)
    if (!page) return notFound()
    const replay = await ctx.db
      .query("posts")
      .withIndex("by_author_and_idempotencyKey", (q) => q.eq("authorPersonId", ctx.person._id).eq("idempotencyKey", idempotencyKey))
      .unique()
    if (replay) {
      if (replay.networkId !== ctx.networkId || replay.groupId !== group._id) return notFound()
      const moderation = await writtenPostModeration(ctx, replay._id)
      return { postId: replay._id, created: false, moderation, announced: moderation === "published" }
    }
    // Deux annonces par semaine et par association (décision 7) : le budget est celui de la PAGE.
    await enforceRateLimit(ctx, "diaspora.association.announce", page._id)
    // Mêmes règles qu'une publication du groupe d'association : portée « diaspora », visibilité du réseau.
    const placed = checked(() => assertPostReach({ reach: "diaspora", reachValues: ctx.network.reachValues }))
    await assertPostPlacement(ctx, { network: ctx.network, authorPersonId: ctx.person._id, page: null, ...placementOf(placed) })
    const body = checked(() => assertPostContent({ body: args.body, mediaCount: 0, isShare: false }))
    const { postId } = await writePost(ctx, {
      network: ctx.network, authorPersonId: ctx.person._id, body, audience: "group", visibility: "network",
      groupId: group._id, ...placed, idempotencyKey,
    })
    const moderation = await writtenPostModeration(ctx, postId)
    // Retenue par la relecture, l'annonce n'est lue de personne : aucun adhérent n'est prévenu.
    if (moderation !== "published") return { postId, created: true, moderation, announced: false }
    await enqueueFanout(ctx, { networkId: ctx.networkId, kind: "association_announcement", subject: { post: postId }, source: { kind: "associationGroupMembers", groupId: group._id } })
    return { postId, created: true, moderation, announced: true }
  },
})

/**
 * La publication annoncée et son groupe, pour CE destinataire : une publication du groupe d'une
 * association de ce réseau, dont il est adhérent VIVANT, qu'il lit encore, et dont il n'est pas
 * l'auteur. `null` sinon.
 */
async function announcedPostFor(ctx: ReadCtx, networkId: Id<"networks">, recipientPersonId: Id<"persons">, postId: Id<"posts">): Promise<{ post: Doc<"posts">; group: Doc<"thematicGroups"> } | null> {
  const post = await ctx.db.get(postId)
  if (!post || post.networkId !== networkId || post.groupId === undefined || post.authorPersonId === recipientPersonId) return null
  const group = await ctx.db.get(post.groupId)
  if (!group || group.networkId !== networkId || group.associationPageId === undefined || !isActiveThematicGroup(group) || (await isThematicGroupRemovedByModeration(ctx, group._id))) return null
  if ((await liveThematicGroupMembership(ctx, group._id, recipientPersonId)) === null) return null
  const network = await ctx.db.get(networkId)
  if (!network || network.status !== "active" || !(await canSeePostDoc(ctx, { network, personId: recipientPersonId }, post))) return null
  return { post, group }
}

/** L'avis `association_announcement` s'écrit-il pour ce destinataire ? (porte d'écriture) */
export async function associationAnnouncementAdmitted(ctx: ReadCtx, networkId: Id<"networks">, recipientPersonId: Id<"persons">, postId: Id<"posts">): Promise<boolean> {
  const person = await ctx.db.get(recipientPersonId)
  if (!person || person.deletionRequestedAt !== undefined || !(await isActiveMember(ctx, networkId, recipientPersonId))) return false
  return (await announcedPostFor(ctx, networkId, recipientPersonId, postId)) !== null
}

/** La même relecture pour une ligne déjà écrite (cloche, transport, ouverture d'un avis poussé). */
export async function associationAnnouncementVisible(ctx: ReadCtx, row: Doc<"notifications">): Promise<boolean> {
  return row.kind === "association_announcement" && row.actorPersonId === undefined && row.subjectPostId !== undefined
    && (await associationAnnouncementAdmitted(ctx, row.networkId, row.recipientPersonId, row.subjectPostId))
}

/** Le groupe et la page de l'association d'une annonce encore lisible par son destinataire ; `null` sinon. */
async function announcementPlace(ctx: ReadCtx, row: Doc<"notifications">): Promise<{ group: Doc<"thematicGroups">; page: Doc<"pages"> } | null> {
  if (!(await associationAnnouncementVisible(ctx, row)) || row.subjectPostId === undefined) return null
  const found = await announcedPostFor(ctx, row.networkId, row.recipientPersonId, row.subjectPostId)
  if (!found || found.group.associationPageId === undefined) return null
  const page = await associationGroupPageOrNull(ctx, row.networkId, found.group.associationPageId, row.recipientPersonId)
  return page ? { group: found.group, page } : null
}

/** La destination d'une annonce : le groupe de l'association (`thematicGroup`), relu à l'instant ; `null` sinon. */
export async function associationAnnouncementTarget(ctx: ReadCtx, row: Doc<"notifications">): Promise<NotificationOpenTarget | null> {
  const place = await announcementPlace(ctx, row)
  return place ? { kind: "thematicGroup", groupId: place.group._id } : null
}

/**
 * Ce que la cloche dit d'une annonce : le groupe (destination typée `thematicGroup`) et la carte
 * PUBLIQUE de l'association, relus à l'instant pour le destinataire ; `null` quand il ne lit plus
 * l'annonce (parti du groupe, annonce retirée, groupe fermé). Ni titre, ni contenu.
 */
export async function associationAnnouncementView(ctx: Pick<QueryCtx, "db" | "storage">, row: Doc<"notifications">): Promise<{ target: NotificationOpenTarget; page: PageCard } | null> {
  const place = await announcementPlace(ctx, row)
  return place ? { target: { kind: "thematicGroup", groupId: place.group._id }, page: await pageCardOf(ctx, place.page) } : null
}
