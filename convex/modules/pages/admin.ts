// Dupliqué de socle/convex/modules/reseauPages/admin.ts @ ad2e7fdc2 — adaptations : réécrit (owner map §6.15) — la console du moteur (`operatorMutation`, opérateur de plateforme vivant) au lieu du superadmin ; plus d'ACTIVATION pour une organisation : la console CRÉE une page d'institution « Officiel » (décision tracée, idempotente par référence d'import), pose la confiance (`isTrustAllowedForOwner` : « Officiel » n'appartient qu'à une institution), retire ou rétablit une page, change son adresse (l'ancienne dans l'historique d'identité) et habilite un premier administrateur (invitation à accepter, identité forte exigée pour une page officielle) ; motif de décision borné ; chaque geste qui ÉCRIT laisse sa ligne au journal du moteur (`appendAudit`, au lieu d'`appendContextAudit`), un geste qui ne change rien n'écrit rien ; avertissement « module Actualités » retiré ; fermeture des directs de la page RÉTABLIE avec le module `live` (lot 16 : le retrait planifie `live/revocation.closePageDirects`, comme `deactivate` au socle) ; liste paginée au lieu de 100 lignes. ; AS-11a : `applyPageStatus` efface l'échéance du sommeil à chaque transition, `setPageStatus("inactive")` sur une page en sommeil reprend la main (journalisé), la console voit `sleepEndsAt`.
/**
 * La CONSOLE des pages — les décisions qui ne se prennent pas depuis une page.
 *
 * Une page d'institution ne naît pas d'un compte : la console la crée (ou un
 * import contractuel, ou la fédération), et c'est elle seule qui pose
 * « Officiel ». Retirer une page ne supprime rien : ses publications cessent
 * d'être servies, ses abonnements demeurent, une réactivation rend tout.
 */
import { assertDecisionReason, type AuditCapacity } from "@antsia/social-domain/audit"
import { assertCountryCode } from "@antsia/social-domain/content"
import {
  assertPageHandle,
  assertPageHasRoomForSignatory,
  assertPageName,
  assertTrustAllowedForOwner,
  normalizePageDescription,
  normalizePageShortName,
  PAGE_SIGNATORIES_MAX,
  pageSleepState,
  pageTrustRank,
} from "@antsia/social-domain/pages"
import { paginationOptsValidator, type PaginationResult } from "convex/server"
import { v } from "convex/values"

import { internal } from "../../_generated/api"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { isActiveMember } from "../../lib/access"
import { checked, fail, failRule, notFound } from "../../lib/errors"
import { operatorMutation, operatorQuery } from "../../lib/functions"
import { requirePlatformAdmin } from "../../lib/operatorIdentity"
import { enforceRateLimit } from "../../lib/rateLimit"
import { contentVisibilityValidator, pageTrustValidator } from "../../lib/validators"
import { assertNativePageManagement, isFederatedPage } from "../federation/mirrorAccess"
import { notifyPerson } from "../notifications/notify"
import { hasJudicialPageHold } from "../moderation/judicialHolds"
import { hasStrongIdentityFor } from "../people/persons"
import { livePersonProfile } from "../people/miniProfile"
import { appendAudit, type AuditEntry, operatorCapacity } from "../platform/audit"
import { assertPageHandleFree, isPageOnRoot, liveSignatoryRole, pageSearchText, signatoryRowOf, signatoryRowsOf } from "./access"
import { applyTeamRoleTransition, removePageTeamRow } from "./signatories"
import { pageStatusValidator } from "./validators"

/** Ce que la console doit voir — l'état RÉEL, sans caviardage (ni identifiant de stockage). */
function toAdminDto(page: Doc<"pages">) {
  return {
    pageId: page._id,
    networkId: page.networkId,
    handle: page.handle,
    name: page.name,
    ownerKind: page.ownerKind,
    trust: page.trust,
    status: page.status,
    visibility: page.visibility,
    country: page.country ?? null,
    importRef: page.importRef ?? null,
    createdAt: page.createdAt,
    deactivatedAt: page.deactivatedAt ?? null,
    /** AS-11a : l'échéance du sommeil posé par un administrateur de la page ; `null` hors sommeil (retrait de l'opérateur ou du juge compris). */
    sleepEndsAt: page.sleepEndsAt ?? null,
  }
}

/** Ce qu'il faut pour faire naître une page d'institution (`insertInstitutionPage`). */
export type InstitutionPageInput = {
  name: string
  handle?: string
  shortName?: string
  description?: string
  country?: string
  /** La règle de visibilité de la page ; la racine ne connaît que `network`. */
  visibility: Doc<"pages">["visibility"]
  /** Référence d'import contractuel : la console seule la pose (idempotence d'un import). */
  importRef?: string
}

/**
 * CH-815 A2 — LE chemin qui fait naître une page d'INSTITUTION « Officiel », partagé par la console
 * (`createInstitutionPage`) et par l'administration d'un réseau (`pages/networkAdmin.createOfficialPage`) :
 * les mêmes règles de nom, d'adresse, de sigle, de description et de pays, l'adresse libre exigée,
 * la confiance « Officiel » et son rang, la lisibilité depuis la racine dénormalisée. L'appelant a
 * relu le motif et choisi la visibilité ; il inscrit sa décision au journal à SON titre.
 */
export async function insertInstitutionPage(ctx: MutationCtx, network: Doc<"networks">, input: InstitutionPageInput, now: number): Promise<{ pageId: Id<"pages">; handle: string }> {
  const name = checked(() => assertPageName(input.name))
  const handle = checked(() => assertPageHandle(input.handle ?? name))
  const shortName = checked(() => normalizePageShortName(input.shortName))
  const description = checked(() => normalizePageDescription(input.description))
  const country = input.country === undefined ? undefined : checked(() => assertCountryCode(input.country ?? ""))
  await assertPageHandleFree(ctx, handle)
  const pageId = await ctx.db.insert("pages", {
    networkId: network._id,
    handle,
    name,
    ...(shortName !== undefined ? { shortName } : {}),
    ...(description !== undefined ? { description } : {}),
    ownerKind: "institution",
    trust: "official",
    trustRank: pageTrustRank("official"),
    ...(country !== undefined ? { country } : {}),
    visibility: input.visibility,
    onRoot: isPageOnRoot(network, input.visibility),
    status: "active",
    ...(input.importRef !== undefined ? { importRef: input.importRef } : {}),
    searchText: pageSearchText({ name, ...(shortName !== undefined ? { shortName } : {}), handle }),
    createdAt: now,
    updatedAt: now,
  })
  return { pageId, handle }
}

/** Qui décide un geste d'équipe sur une page d'institution, à quel titre, et pourquoi. */
type InstitutionDecision = { actorPersonId: Id<"persons">; capacity: AuditCapacity; motive: string; now: number }

/**
 * CH-815 A2 — HABILITER l'administrateur d'une page d'institution : le chemin partagé par la console
 * (`grantPageAdmin`) et par l'administration du réseau (`pages/networkAdmin`). C'est une INVITATION que
 * la personne accepte ; signer pour une page officielle exige une identité forte (IDN `loa ≥ 2`,
 * `PAGE_SIGNATORY_IDENTITY_REQUIRED`), relue encore à l'acceptation. Déjà administratrice : rien n'est
 * écrit, ni trace ni cloche. `requireRoom` : une ligne neuve respecte le plafond de l'équipe. La ligne
 * de journal (`page.signatory_grant`, à titre de l'appelant) est RENDUE, et l'appelant l'inscrit dans sa
 * définition même (cliquets `operator-audit`, `network-admin-audit`) ; `null` : rien n'a changé.
 */
export async function grantInstitutionAdmin(ctx: MutationCtx, page: Doc<"pages">, person: Doc<"persons">, decision: InstitutionDecision & { requireRoom: boolean }): Promise<{ invited: boolean; audit: AuditEntry | null }> {
  if (page.trust === "official" && !(await hasStrongIdentityFor(ctx, person._id))) return failRule("PAGE_SIGNATORY_IDENTITY_REQUIRED")
  const existing = await signatoryRowOf(ctx, page._id, person._id)
  if (existing?.role === "admin") return { invited: existing.acceptedAt === undefined, audit: null }
  const { now } = decision
  if (existing) {
    await ctx.db.patch(existing._id, { role: "admin", authorityRevision: (existing.authorityRevision ?? 0) + 1, updatedAt: now })
    // AS-10 : un modérateur accepté promu administrateur parle désormais au nom de la page.
    const accepted = existing.acceptedAt !== undefined
    // AS-10 (antsia#184) : la décision ne se nomme pas dans l'avis ; son auteur n'est pas avisé de son geste.
    await applyTeamRoleTransition(ctx, {
      networkId: page.networkId, pageId: page._id, personId: person._id, before: { role: existing.role, accepted }, after: { role: "admin", accepted },
      gesture: { actorPersonId: null, byPersonId: decision.actorPersonId },
    })
  } else {
    if (decision.requireRoom) {
      const count = (await signatoryRowsOf(ctx, page._id)).length
      checked(() => assertPageHasRoomForSignatory(count))
    }
    await ctx.db.insert("pageSignatories", { networkId: page.networkId, pageId: page._id, personId: person._id, role: "admin", authorityRevision: 0, createdAt: now, updatedAt: now })
  }
  const invited = existing === null || existing.acceptedAt === undefined
  // PG-01 : l'invitation sonne chez la personne habilitée (sans acteur : la décision ne se nomme pas).
  if (invited) await notifyPerson(ctx, { networkId: page.networkId, recipientPersonId: person._id, kind: "page_signatory_invite", subject: { page: page._id } })
  return {
    invited,
    audit: {
      action: "page.signatory_grant",
      capacity: decision.capacity,
      actorPersonId: decision.actorPersonId,
      networkId: page.networkId,
      subject: { table: "pages", id: page._id },
      details: { reason: decision.motive, targetPersonId: person._id, role: "admin", previousRole: existing?.role ?? null, invited: existing === null },
      at: now,
    },
  }
}

/**
 * CH-815 A2 — RETIRER une personne de l'équipe d'une page d'institution, par décision motivée
 * (`page.signatory_revoke`, à titre de l'appelant) : le retrait de l'équipe (`removePageTeamRow` :
 * ligne effacée, invitation en attente résolue, directs de la page coupés). La ligne de journal est
 * RENDUE à l'appelant, qui l'inscrit ; `null` : la personne n'y était pas, rien n'est écrit.
 */
export async function revokeInstitutionTeamMember(ctx: MutationCtx, page: Doc<"pages">, personId: Id<"persons">, decision: InstitutionDecision): Promise<AuditEntry | null> {
  const row = await signatoryRowOf(ctx, page._id, personId)
  if (!row) return null
  await removePageTeamRow(ctx, page, row)
  return {
    action: "page.signatory_revoke",
    capacity: decision.capacity,
    actorPersonId: decision.actorPersonId,
    networkId: page.networkId,
    subject: { table: "pages", id: page._id },
    details: { reason: decision.motive, targetPersonId: personId, role: row.role },
    at: decision.now,
  }
}

/** Le signataire d'une page d'institution tel que l'administration le voit : l'identifiant et le nom publiés, et si l'invitation est acceptée. */
export type InstitutionSignatory = { personId: Id<"persons">; handle: string | null; displayName: string | null; accepted: boolean }

/**
 * CH-815 A2 — LE signataire d'une page d'institution : son premier administrateur ACCEPTÉ et membre
 * actif du réseau de la page ; sinon la première invitation d'administrateur en attente ; sinon `null`.
 * L'état de la page n'entre pas en compte (une page en sommeil garde son équipe, figée). Borné par le
 * plafond des signataires ; nom et identifiant seulement s'ils sont publiés.
 */
export async function institutionSignatoryOf(ctx: Pick<QueryCtx, "db">, page: Doc<"pages">): Promise<InstitutionSignatory | null> {
  const admins = (await signatoryRowsOf(ctx, page._id)).filter((row) => row.role === "admin").sort((a, b) => a.createdAt - b.createdAt)
  let pending: Doc<"pageSignatories"> | null = null
  for (const row of admins) {
    if (row.acceptedAt === undefined) {
      pending ??= row
      continue
    }
    if (await isActiveMember(ctx, page.networkId, row.personId)) return await signatoryLabel(ctx, row.personId, true)
  }
  return pending ? await signatoryLabel(ctx, pending.personId, false) : null
}

async function signatoryLabel(ctx: Pick<QueryCtx, "db">, personId: Id<"persons">, accepted: boolean): Promise<InstitutionSignatory> {
  const person = await livePersonProfile(ctx, personId)
  return { personId, handle: person?.handle ?? null, displayName: person?.displayName ?? null, accepted }
}

/**
 * Créer une page d'INSTITUTION, « Officiel » d'emblée — la décision tracée qui
 * seule y mène. Idempotente par référence d'import : rejouée, elle rend la page
 * déjà créée sans rien réécrire.
 */
export const createInstitutionPage = operatorMutation({
  args: {
    networkId: v.id("networks"),
    name: v.string(),
    handle: v.optional(v.string()),
    shortName: v.optional(v.string()),
    description: v.optional(v.string()),
    country: v.optional(v.string()),
    visibility: v.optional(contentVisibilityValidator),
    importRef: v.optional(v.string()),
    reason: v.string(),
  },
  returns: v.object({ pageId: v.id("pages"), handle: v.string(), created: v.boolean() }),
  handler: async (ctx, args) => {
    requirePlatformAdmin(ctx)
    await enforceRateLimit(ctx, "operator.page", ctx.person._id)
    const motive = checked(() => assertDecisionReason(args.reason, 10))
    const network = await ctx.db.get(args.networkId)
    if (!network || network.status !== "active") return notFound()
    if (args.importRef !== undefined) {
      const existing = await ctx.db
        .query("pages")
        .withIndex("by_network_importRef", (q) => q.eq("networkId", network._id).eq("importRef", args.importRef))
        .unique()
      if (existing) {
        await assertNativePageManagement(ctx, existing._id)
        return { pageId: existing._id, handle: existing.handle, created: false }
      }
    }
    const now = Date.now()
    const { pageId, handle } = await insertInstitutionPage(ctx, network, {
      name: args.name,
      ...(args.handle !== undefined ? { handle: args.handle } : {}),
      ...(args.shortName !== undefined ? { shortName: args.shortName } : {}),
      ...(args.description !== undefined ? { description: args.description } : {}),
      ...(args.country !== undefined ? { country: args.country } : {}),
      visibility: network.kind === "root" ? "network" : (args.visibility ?? "network"),
      ...(args.importRef !== undefined ? { importRef: args.importRef } : {}),
    }, now)
    await appendAudit(ctx, {
      action: "page.create_official",
      capacity: operatorCapacity(ctx.operator),
      actorPersonId: ctx.person._id,
      networkId: network._id,
      subject: { table: "pages", id: pageId },
      details: { reason: motive, handle, importRef: args.importRef ?? null },
      at: now,
    })
    return { pageId, handle, created: true }
  },
})

/**
 * Poser la CONFIANCE d'une page — « Officiel » à une institution seulement,
 * « Vérifié » ou « Communauté » à toute page. Un appel qui ne change rien
 * n'écrit rien, trace comprise.
 */
export const setPageTrust = operatorMutation({
  args: { pageId: v.id("pages"), trust: pageTrustValidator, reason: v.string() },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    requirePlatformAdmin(ctx)
    await enforceRateLimit(ctx, "operator.page", ctx.person._id)
    const motive = checked(() => assertDecisionReason(args.reason, 10))
    const page = await ctx.db.get(args.pageId)
    if (!page) return notFound()
    await assertNativePageManagement(ctx, page._id)
    checked(() => assertTrustAllowedForOwner(page.ownerKind, args.trust))
    if (page.trust === args.trust) return { changed: false }
    const now = Date.now()
    await ctx.db.patch(page._id, { trust: args.trust, trustRank: pageTrustRank(args.trust), updatedAt: now })
    await appendAudit(ctx, {
      action: "page.trust_set",
      capacity: operatorCapacity(ctx.operator),
      actorPersonId: ctx.person._id,
      networkId: page.networkId,
      subject: { table: "pages", id: page._id },
      details: { reason: motive, previousTrust: page.trust, trust: args.trust },
      at: now,
    })
    return { changed: true }
  },
})

/**
 * L'effet d'un retrait ou d'un rétablissement de page, partagé par la console (`setPageStatus`), par
 * les mesures sur ordre du juge (SU01h, `moderation/measures.ts`, qui journalisent leur geste) et par
 * le sommeil (AS-11a, `pages/sleep.ts`, qui pose l'échéance APRÈS cet appel). Toute transition efface
 * l'échéance du sommeil : un retrait ou un rétablissement décidé ailleurs reprend la main.
 */
export async function applyPageStatus(ctx: MutationCtx, page: Doc<"pages">, status: Doc<"pages">["status"], now: number): Promise<void> {
  await ctx.db.patch(page._id, { status, deactivatedAt: status === "inactive" ? now : undefined, sleepEndsAt: undefined, updatedAt: now })
  if (status === "inactive") await ctx.scheduler.runAfter(0, internal.modules.live.revocation.closePageDirects, { pageId: page._id, cursor: null, revokedAt: now })
}

/**
 * Retirer (`inactive`) ou rétablir (`active`) une page. RIEN n'est supprimé :
 * ses publications cessent d'être servies — par le fil, le mur, la recherche et
 * leur lien —, ses abonnements demeurent, une réactivation les rend toutes.
 * SU01h : une page mise hors ligne sur ordre du juge ne se rétablit pas tant que la mesure vit.
 */
export const setPageStatus = operatorMutation({
  args: { pageId: v.id("pages"), status: pageStatusValidator, reason: v.string() },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    requirePlatformAdmin(ctx)
    await enforceRateLimit(ctx, "operator.page", ctx.person._id)
    const motive = checked(() => assertDecisionReason(args.reason, 10))
    const page = await ctx.db.get(args.pageId)
    if (!page) return notFound()
    const now = Date.now()
    // AS-11a : retirer une page EN SOMMEIL (endormie ou échue) n'est pas un geste nul — l'opérateur
    // reprend la main : l'échéance s'efface, la réactivation par l'équipe se ferme, la page reste
    // retirée depuis le début de son sommeil (ses directs sont déjà fermés).
    const takesOverSleep = args.status === "inactive" && pageSleepState(page, now) !== "none"
    if (page.status === args.status && !takesOverSleep) return { changed: false }
    if (args.status === "active" && await hasJudicialPageHold(ctx, page._id)) return fail("conflict")
    if (takesOverSleep) await ctx.db.patch(page._id, { sleepEndsAt: undefined, updatedAt: now })
    else await applyPageStatus(ctx, page, args.status, now)
    await appendAudit(ctx, {
      action: "page.status_set",
      capacity: operatorCapacity(ctx.operator),
      actorPersonId: ctx.person._id,
      networkId: page.networkId,
      subject: { table: "pages", id: page._id },
      details: { reason: motive, previousStatus: page.status, status: args.status, ...(page.sleepEndsAt !== undefined ? { previousSleepEndsAt: page.sleepEndsAt } : {}) },
      at: now,
    })
    return { changed: true }
  },
})

/**
 * Changer l'ADRESSE d'une page. L'ancienne n'est PAS réservée : un lien partagé
 * vers elle cessera d'aboutir — aucune redirection n'existe (PG-01 : constaté,
 * rien d'ajouté) — c'est pourquoi le geste appartient à la console, et pourquoi
 * l'historique d'identité garde l'ancienne adresse (c'est elle que cherchera qui
 * suit un lien mort).
 */
export const setPageHandle = operatorMutation({
  args: { pageId: v.id("pages"), handle: v.string(), reason: v.string() },
  returns: v.object({ handle: v.string() }),
  handler: async (ctx, args) => {
    requirePlatformAdmin(ctx)
    await enforceRateLimit(ctx, "operator.page", ctx.person._id)
    const motive = checked(() => assertDecisionReason(args.reason, 10))
    const page = await ctx.db.get(args.pageId)
    if (!page) return notFound()
    await assertNativePageManagement(ctx, page._id)
    const handle = checked(() => assertPageHandle(args.handle))
    if (handle === page.handle) return { handle }
    await assertPageHandleFree(ctx, handle, page._id)
    const now = Date.now()
    await ctx.db.patch(page._id, { handle, searchText: pageSearchText({ name: page.name, ...(page.shortName !== undefined ? { shortName: page.shortName } : {}), handle }), updatedAt: now })
    await ctx.db.insert("pageIdentityHistory", { networkId: page.networkId, pageId: page._id, actorPersonId: ctx.person._id, previous: { handle: page.handle }, at: now })
    await appendAudit(ctx, {
      action: "page.handle_set",
      capacity: operatorCapacity(ctx.operator),
      actorPersonId: ctx.person._id,
      networkId: page.networkId,
      subject: { table: "pages", id: page._id },
      details: { reason: motive, previousHandle: page.handle, handle },
      at: now,
    })
    return { handle }
  },
})

/**
 * HABILITER un administrateur — la procédure tracée d'une page d'institution
 * (EXF-DG-20 : l'agent du poste, rôle confirmé hors ligne). C'est une
 * INVITATION que la personne accepte ; signer pour une page officielle exige
 * une identité forte (IDN `loa ≥ 2`), relue encore à l'acceptation.
 */
export const grantPageAdmin = operatorMutation({
  args: { pageId: v.id("pages"), personId: v.id("persons"), reason: v.string() },
  returns: v.object({ invited: v.boolean() }),
  handler: async (ctx, args) => {
    requirePlatformAdmin(ctx)
    await enforceRateLimit(ctx, "operator.page", ctx.person._id)
    const motive = checked(() => assertDecisionReason(args.reason, 10))
    const page = await ctx.db.get(args.pageId)
    const person = await ctx.db.get(args.personId)
    if (!page || page.status !== "active" || !person) return notFound()
    await assertNativePageManagement(ctx, page._id)
    // CH-815 A2 : le chemin partagé avec l'administration du réseau (la console garde son absence de plafond).
    const { invited, audit } = await grantInstitutionAdmin(ctx, page, person, { actorPersonId: ctx.person._id, capacity: operatorCapacity(ctx.operator), motive, now: Date.now(), requireRoom: false })
    if (audit) await appendAudit(ctx, audit)
    return { invited }
  },
})

/**
 * Les administrateurs VIVANTS d'une page, au sens de `liveSignatoryRole` : habilitation
 * acceptée, page active et native, adhésion active au réseau de la page (ni partie, ni
 * suspendue), identité forte relue pour une page officielle. Borné par le plafond des signataires.
 */
async function liveAdminCount(ctx: Pick<QueryCtx, "db">, page: Doc<"pages">): Promise<number> {
  const admins = await ctx.db
    .query("pageSignatories")
    .withIndex("by_page_role", (q) => q.eq("pageId", page._id).eq("role", "admin"))
    .take(PAGE_SIGNATORIES_MAX + 1)
  let live = 0
  for (const row of admins) if ((await liveSignatoryRole(ctx, page, row.personId)) === "admin") live += 1
  return live
}

/**
 * PG-01 — l'état de GOUVERNANCE d'une page pour la console : ses administrateurs vivants, les
 * invitations d'administrateur qui attendent leur réponse, et si elle est reflétée (alors gérée
 * par sa source, jamais ici). `null` pour une page inconnue.
 */
export const pageGovernance = operatorQuery({
  args: { pageId: v.id("pages") },
  returns: v.union(v.null(), v.object({ liveAdmins: v.number(), pendingAdmins: v.number(), federated: v.boolean() })),
  handler: async (ctx, args) => {
    const page = await ctx.db.get(args.pageId)
    if (!page) return null
    if (await isFederatedPage(ctx, page._id)) return { liveAdmins: 0, pendingAdmins: 0, federated: true }
    const pendingAdmins = (await signatoryRowsOf(ctx, page._id)).filter((row) => row.role === "admin" && row.acceptedAt === undefined).length
    return { liveAdmins: await liveAdminCount(ctx, page), pendingAdmins, federated: false }
  },
})

/**
 * PG-01 — l'ADMINISTRATEUR DE SECOURS d'une page abandonnée : seulement quand la page n'a plus
 * AUCUN administrateur vivant — jamais une prise de contrôle d'une page encore tenue. La
 * personne désignée doit être membre active du réseau de la page, sans effacement demandé, et
 * présenter une identité forte pour une page officielle (règles de `grantPageAdmin`). Comme toute
 * habilitation nouvelle, c'est une INVITATION qu'elle accepte (cloche `page_signatory_invite`) ;
 * un signataire déjà accepté devient administrateur aussitôt. Décision motivée, tracée
 * (`page.signatory_grant`, `rescue`), rejouée sans effet.
 */
export const grantRescuePageAdmin = operatorMutation({
  args: { pageId: v.id("pages"), personId: v.id("persons"), reason: v.string() },
  returns: v.object({ invited: v.boolean() }),
  handler: async (ctx, args) => {
    requirePlatformAdmin(ctx)
    await enforceRateLimit(ctx, "operator.page", ctx.person._id)
    const motive = checked(() => assertDecisionReason(args.reason, 10))
    const page = await ctx.db.get(args.pageId)
    const person = await ctx.db.get(args.personId)
    if (!page || page.status !== "active" || !person) return notFound()
    await assertNativePageManagement(ctx, page._id)
    if ((await liveAdminCount(ctx, page)) > 0) return failRule("PAGE_HAS_LIVE_ADMIN")
    if (person.deletionRequestedAt !== undefined || !(await isActiveMember(ctx, page.networkId, person._id))) return failRule("PAGE_RESCUE_INELIGIBLE")
    if (page.trust === "official" && !(await hasStrongIdentityFor(ctx, person._id))) return failRule("PAGE_SIGNATORY_IDENTITY_REQUIRED")
    const existing = await signatoryRowOf(ctx, page._id, person._id)
    // Rejouée : l'invitation de secours attend déjà sa réponse — rien de neuf, ni trace ni cloche.
    if (existing?.role === "admin" && existing.acceptedAt === undefined) return { invited: true }
    const now = Date.now()
    if (existing) {
      await ctx.db.patch(existing._id, { role: "admin", authorityRevision: (existing.authorityRevision ?? 0) + 1, updatedAt: now })
      // AS-10 : un modérateur accepté promu administrateur de secours parle désormais au nom de la page.
      const accepted = existing.acceptedAt !== undefined
      await applyTeamRoleTransition(ctx, {
        networkId: page.networkId, pageId: page._id, personId: person._id, before: { role: existing.role, accepted }, after: { role: "admin", accepted },
        gesture: { actorPersonId: null, byPersonId: ctx.person._id },
      })
    } else {
      const count = (await signatoryRowsOf(ctx, page._id)).length
      checked(() => assertPageHasRoomForSignatory(count))
      await ctx.db.insert("pageSignatories", { networkId: page.networkId, pageId: page._id, personId: person._id, role: "admin", authorityRevision: 0, createdAt: now, updatedAt: now })
    }
    const invited = existing === null || existing.acceptedAt === undefined
    await appendAudit(ctx, {
      action: "page.signatory_grant",
      capacity: operatorCapacity(ctx.operator),
      actorPersonId: ctx.person._id,
      networkId: page.networkId,
      subject: { table: "pages", id: page._id },
      details: { reason: motive, targetPersonId: person._id, role: "admin", previousRole: existing?.role ?? null, invited, rescue: true, liveAdmins: 0 },
      at: now,
    })
    if (invited) await notifyPerson(ctx, { networkId: page.networkId, recipientPersonId: person._id, kind: "page_signatory_invite", subject: { page: page._id } })
    return { invited }
  },
})

/** Les pages d'un réseau pour la console — l'état réel, les plus récentes d'abord, paginées. */
export const paginatePages = operatorQuery({
  args: { networkId: v.id("networks"), status: v.optional(pageStatusValidator), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<ReturnType<typeof toAdminDto>>> => {
    const opts = { ...args.paginationOpts, numItems: Math.min(Math.max(Math.trunc(args.paginationOpts.numItems), 1), 100) }
    const status = args.status ?? "active"
    const result = await ctx.db
      .query("pages")
      .withIndex("by_network_status_trustRank_createdAt", (q) => q.eq("networkId", args.networkId).eq("status", status))
      .order("desc")
      .paginate(opts)
    return { ...result, page: result.page.map(toAdminDto) }
  },
})

