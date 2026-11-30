/**
 * PG-01 — garde des avis de GOUVERNANCE d'une page : l'invitation à signer
 * (`page_signatory_invite`, sujet la page) et la revendication tranchée
 * (`page_claim_decided`, sujet la revendication). Aucun écrivain de cloche ici :
 * la porte unique `notify.ts` la lit sans cycle, comme la cloche (`policy.ts`)
 * et la destination typée (`targets.ts`).
 *
 * Réutilisée à l'écriture, avant tout transport et à l'ouverture d'un avis
 * poussé : une invitation déjà tranchée, retirée ou dont la page est retirée ne
 * fait plus rien sonner ; une décision ne regarde que SON demandeur, dans le
 * réseau de la revendication. La cible relit la page avec les droits du lecteur.
 *
 * AS-10 (antsia#184) — même rôle pour l'avis de CHANGEMENT DE RÔLE (`page_role_changed`, sujet la
 * page) : il ne s'écrit, ne se transporte et ne s'ouvre que pour un membre ACCEPTÉ et vivant de
 * l'équipe de la page — modérateur compris : une rétrogradation en modérateur s'annonce —, et la
 * cloche relit son rôle ACTUEL (jamais un rôle stocké).
 */
import type { PageGovernanceNoticeKind } from "@antsia/social-domain/notifications"
import type { NotificationOpenTarget } from "@antsia/social-domain/notificationOpenTarget"
import type { PageTeamRole } from "@antsia/social-domain/pages"

import type { Doc, Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { isActiveMember } from "../../lib/access"
import type { NotificationSubjectRef } from "../notifications/notify"
import { livePageTeamRole, readablePageOrNull, signatoryRowOf } from "./access"

type ReadCtx = Pick<QueryCtx, "db">

/** La personne reçoit-elle encore la cloche de ce réseau ? Membre active, sans effacement demandé. */
async function liveRecipient(ctx: ReadCtx, networkId: Id<"networks">, personId: Id<"persons">): Promise<boolean> {
  const person = await ctx.db.get(personId)
  return !!person && person.deletionRequestedAt === undefined && (await isActiveMember(ctx, networkId, personId))
}

/** L'invitation à signer de cette personne attend-elle ENCORE sa réponse, sur une page active de ce réseau ? */
async function invitationStillPending(ctx: ReadCtx, networkId: Id<"networks">, pageId: Id<"pages">, personId: Id<"persons">): Promise<boolean> {
  const page = await ctx.db.get(pageId)
  if (!page || page.networkId !== networkId || page.status !== "active") return false
  const row = await signatoryRowOf(ctx, page._id, personId)
  return row !== null && row.acceptedAt === undefined
}

/** La revendication TRANCHÉE de cette personne, dans ce réseau ; `null` sinon. */
async function decidedClaimOf(ctx: ReadCtx, networkId: Id<"networks">, claimId: Id<"pageClaims">, personId: Id<"persons">): Promise<Doc<"pageClaims"> | null> {
  const claim = await ctx.db.get(claimId)
  if (!claim || claim.networkId !== networkId || claim.claimantPersonId !== personId) return null
  return claim.status === "approved" || claim.status === "rejected" ? claim : null
}

/** L'avis d'un genre de gouvernance s'écrit-il pour ce destinataire et ce sujet ? (porte d'écriture) */
export async function pageGovernanceNoticeAdmitted(
  ctx: ReadCtx,
  networkId: Id<"networks">,
  recipientPersonId: Id<"persons">,
  kind: PageGovernanceNoticeKind,
  subject: NotificationSubjectRef | undefined,
): Promise<boolean> {
  if (!subject || !(await liveRecipient(ctx, networkId, recipientPersonId))) return false
  if (kind === "page_signatory_invite") return "page" in subject && (await invitationStillPending(ctx, networkId, subject.page, recipientPersonId))
  return "pageClaim" in subject && (await decidedClaimOf(ctx, networkId, subject.pageClaim, recipientPersonId)) !== null
}

/** La même relecture pour une ligne déjà écrite (transport, ouverture d'un avis poussé). */
export async function pageGovernanceNoticeVisible(ctx: ReadCtx, row: Doc<"notifications">): Promise<boolean> {
  if (row.actorPersonId !== undefined) return false
  if (row.kind === "page_signatory_invite") return row.subjectPageId !== undefined && (await pageGovernanceNoticeAdmitted(ctx, row.networkId, row.recipientPersonId, row.kind, { page: row.subjectPageId }))
  if (row.kind === "page_claim_decided") return row.subjectPageClaimId !== undefined && (await pageGovernanceNoticeAdmitted(ctx, row.networkId, row.recipientPersonId, row.kind, { pageClaim: row.subjectPageClaimId }))
  return false
}

/**
 * La destination d'un avis de gouvernance : la PAGE, si le destinataire la lit à l'instant
 * depuis le réseau de l'avis (invitation : la page désignée ; décision : la page de SA
 * revendication). `null` sinon — la ligne garde alors « Marquer lu ».
 */
export async function pageGovernanceTarget(ctx: ReadCtx, row: Doc<"notifications">): Promise<NotificationOpenTarget | null> {
  const network = await ctx.db.get(row.networkId)
  if (!network || network.status !== "active") return null
  let pageId: Id<"pages"> | null = null
  if (row.kind === "page_signatory_invite") pageId = row.subjectPageId ?? null
  else if (row.kind === "page_claim_decided" && row.subjectPageClaimId !== undefined) {
    const claim = await ctx.db.get(row.subjectPageClaimId)
    pageId = claim && claim.networkId === row.networkId && claim.claimantPersonId === row.recipientPersonId ? claim.pageId : null
  }
  if (pageId === null) return null
  const page = await readablePageOrNull(ctx, network, pageId, row.recipientPersonId)
  return page ? { kind: "page", pageId: page._id, pageHandle: page.handle } : null
}

/**
 * AS-10 (antsia#184) — le rôle ACTUEL de la personne dans l'équipe d'une page de ce réseau (ligne
 * acceptée, page active et native, adhésion active, identité forte pour une page officielle), ou
 * `null`. Modérateur compris : l'avis d'un changement de rôle regarde toute l'équipe.
 */
async function currentTeamRole(ctx: ReadCtx, networkId: Id<"networks">, pageId: Id<"pages">, personId: Id<"persons">): Promise<PageTeamRole | null> {
  const page = await ctx.db.get(pageId)
  if (!page || page.networkId !== networkId) return null
  return await livePageTeamRole(ctx, page, personId)
}

/** L'avis `page_role_changed` s'écrit-il pour ce destinataire et cette page ? (porte d'écriture) */
export async function pageRoleNoticeAdmitted(ctx: ReadCtx, networkId: Id<"networks">, recipientPersonId: Id<"persons">, pageId: Id<"pages">): Promise<boolean> {
  return (await liveRecipient(ctx, networkId, recipientPersonId)) && (await currentTeamRole(ctx, networkId, pageId, recipientPersonId)) !== null
}

/** La même relecture pour une ligne déjà écrite (transport, ouverture d'un avis poussé). */
export async function pageRoleNoticeVisible(ctx: ReadCtx, row: Doc<"notifications">): Promise<boolean> {
  return row.kind === "page_role_changed" && row.subjectPageId !== undefined && (await pageRoleNoticeAdmitted(ctx, row.networkId, row.recipientPersonId, row.subjectPageId))
}

/** Le rôle ACTUEL que dit la ligne, relu à l'instant ; `null` quand la personne n'est plus dans l'équipe. */
export async function pageRoleNoticeRole(ctx: ReadCtx, row: Doc<"notifications">): Promise<PageTeamRole | null> {
  if (row.kind !== "page_role_changed" || row.subjectPageId === undefined || !(await liveRecipient(ctx, row.networkId, row.recipientPersonId))) return null
  return await currentTeamRole(ctx, row.networkId, row.subjectPageId, row.recipientPersonId)
}

/**
 * La destination d'un avis de changement de rôle : la PAGE, si son destinataire est encore dans son
 * équipe et la lit à l'instant depuis le réseau de l'avis — chaque application la mène où se lit
 * l'équipe (DIASPORA.GA : l'onglet « Équipe » de la gestion de la page). `null` sinon.
 */
export async function pageRoleNoticeTarget(ctx: ReadCtx, row: Doc<"notifications">): Promise<NotificationOpenTarget | null> {
  if (row.subjectPageId === undefined || (await pageRoleNoticeRole(ctx, row)) === null) return null
  const network = await ctx.db.get(row.networkId)
  if (!network || network.status !== "active") return null
  const page = await readablePageOrNull(ctx, network, row.subjectPageId, row.recipientPersonId)
  return page ? { kind: "page", pageId: page._id, pageHandle: page.handle } : null
}
