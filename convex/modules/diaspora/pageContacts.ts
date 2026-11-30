/**
 * Prise de contact avec une page DIASPORA.GA (IM-06 du plan 04, AS-07 du plan 07 ;
 * nature `diasporaPageContact` du contrat CONVERSATION-CONTEXTUELLE-V1, ADR-0046).
 *
 * Un membre écrit à une page sans coordonnée : motif pris dans une liste fermée, premier message
 * en texte seul, consentement explicite à montrer son nom publié à l'équipe. L'équipe ACCEPTE (la
 * conversation contextuelle s'ouvre, la page y répond d'une seule voix) ou DÉCLINE par un motif
 * fermé, dit au demandeur sans nom de signataire. Le demandeur retire tant que rien n'est accepté ;
 * chacun clôt une prise acceptée. Une seule prise de contact en cours par personne et par page.
 *
 * La page choisit d'accueillir les prises de contact (fermé par défaut, réglage de ses
 * administrateurs), et seule une page vérifiée ou officielle peut l'ouvrir (décision 3 du plan 04).
 * La conversation reste fermée tant que la politique de la nature est fermée dans le réseau : son
 * ouverture est un geste de console (aucun module n'est ouvert par ce fichier).
 *
 * Gardes, dans l'ordre du moteur : adhésion et fonctionnalité « pages » (constructeurs), seau de
 * débit, puis droit : le DEMANDEUR, ou un SIGNATAIRE VIVANT de la page relu à chaque geste. Une prise
 * de contact d'autrui est introuvable (refus indistinct). Les règles viennent de `@diaspora-ga/domain`.
 * Avis (IM-06 suite, 30/11/2026), par la porte unique et dans la transaction du geste : à l'équipe
 * vivante de la page à l'arrivée (`page_contact_received`, vingt signataires au plus), au demandeur à
 * l'acceptation ou au refus (`page_contact_accepted`, `page_contact_declined`) — sans motif, message
 * ni nom de signataire ; la conversation acceptée a déjà les siens (`contextual_message`).
 *
 * Signalement (IM-06 suite) : le premier message est signalable par l'équipe vivante de la page, par
 * le circuit de modération du moteur (surface `diasporaPageContact`, propriétaire : le demandeur). Un
 * message retiré sort de la liste de l'équipe ; une prise de contact encore en attente est déclinée
 * (`moderationTargets.ts`).
 */
import {
  availablePageContactActions,
  checkPageContactTransition,
  isPageContactIdempotencyKey,
  normalizePageContactDraft,
  PAGE_CONTACT_ACTIONS,
  PAGE_CONTACT_OPEN_STATUSES,
  pageContactFingerprint,
  pageContactsAllowedForTrust,
  parsePageContactDeclineReason,
  type PageContactAction,
  type PageContactActor,
  type PageContactRefusal,
  type Result,
} from "@diaspora-ga/domain"
import { paginationOptsValidator, paginationResultValidator, type PaginationOptions, type PaginationResult } from "convex/server"
import { v } from "convex/values"

import type { Doc, Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { fail, failAppRule, notFound } from "../../lib/errors"
import { networkMutation, networkQuery } from "../../lib/functions"
import { enforceRateLimit } from "../../lib/rateLimit"
import { literals } from "../../lib/validators"
import { openContextualConversation, syncContextualConversation } from "../contextualMessaging/hooks"
import { livePageTeamRole, liveSignatoryRole, readablePageOrNull } from "../pages/access"
import { livePersonProfile } from "../people/miniProfile"
import { assertDiasporaNetwork, assertPageOpenTo } from "./facts"
import { isServedTo } from "./moderationContent"
import { pageContactCloserValidator, pageContactDeclineReasonValidator, pageContactReasonValidator, pageContactStatusValidator } from "./pageContactsTables"
import { noticePageContactAnswered, noticePageContactRequested } from "./serviceNotifications"

const LIST_PAGE_MAX = 50
const LIST_PAGE_BYTES = 1024 * 1024

type NetworkScope = { network: Doc<"networks">; networkId: Id<"networks">; person: Doc<"persons"> }
type ReadScope = QueryCtx & NetworkScope

/** La conversation de la prise de contact : ouverte à l'acceptation, resynchronisée à chaque transition. */
const conversationOf = (id: Id<"pageContacts">) => ({ kind: "diasporaPageContact", id }) as const

// ═══════════════════════════════════════════════════════════════
// Refus et gardes
// ═══════════════════════════════════════════════════════════════

const CONFLICT_REFUSALS: ReadonlySet<PageContactRefusal> = new Set<PageContactRefusal>(["page_contact_already_open", "page_contact_idempotency_conflict", "page_contact_not_pending"])
const POLICY_REFUSALS: ReadonlySet<PageContactRefusal> = new Set<PageContactRefusal>(["page_contact_closed", "page_contact_own_page", "page_contact_consent_required", "page_contact_trust_required"])

/** Un refus de la tranche, traduit par DIASPORA.GA (`errors.<code>`) ; une saisie invalide est `invalidArgument`. */
function refuseRule(code: PageContactRefusal): never {
  return failAppRule(code, {}, CONFLICT_REFUSALS.has(code) ? "conflict" : POLICY_REFUSALS.has(code) ? "policyRefused" : "invalidArgument")
}

function ruled<T>(result: Result<T, PageContactRefusal>): T {
  if (result.ok) return result.value
  return refuseRule(result.code)
}

function boundedPage(options: PaginationOptions): PaginationOptions {
  return {
    ...options,
    numItems: Math.min(Math.max(Math.trunc(options.numItems), 1), LIST_PAGE_MAX),
    maximumBytesRead: Math.min(options.maximumBytesRead ?? LIST_PAGE_BYTES, LIST_PAGE_BYTES),
  }
}

/** Le réglage d'accueil d'une page : l'absence de ligne vaut « fermée ». */
async function settingsOf(ctx: Pick<QueryCtx, "db">, networkId: Id<"networks">, pageId: Id<"pages">): Promise<Doc<"pageContactSettings"> | null> {
  return await ctx.db.query("pageContactSettings").withIndex("by_network_and_page", (q) => q.eq("networkId", networkId).eq("pageId", pageId)).unique()
}

/** La page accueille-t-elle les prises de contact maintenant ? Active, vérifiée ou officielle, réglage ouvert. */
async function pageAcceptsContacts(ctx: Pick<QueryCtx, "db">, page: Doc<"pages">): Promise<boolean> {
  if (page.status !== "active" || !pageContactsAllowedForTrust(page.trust)) return false
  return (await settingsOf(ctx, page.networkId, page._id))?.acceptsContacts === true
}

/** La page de la prise de contact, si l'appelant y parle encore : signataire VIVANT d'une page active du réseau. */
async function pageOfSignatory(ctx: ReadScope, contact: Doc<"pageContacts">): Promise<Doc<"pages"> | null> {
  const page = await ctx.db.get(contact.pageId)
  if (!page || page.networkId !== ctx.networkId) return null
  return (await liveSignatoryRole(ctx, page, ctx.person._id)) === null ? null : page
}

/** Le lecteur PARTICIPE (demandeur, ou signataire vivant de la page) ; sinon `null`. */
async function participantOf(ctx: ReadScope, contactId: Id<"pageContacts">): Promise<{ contact: Doc<"pageContacts">; actor: PageContactActor } | null> {
  const contact = await ctx.db.get(contactId)
  if (!contact || contact.networkId !== ctx.networkId) return null
  // Le demandeur d'abord : une personne qui serait aussi signataire n'agit que comme demandeur (§3.3).
  if (contact.requesterPersonId === ctx.person._id) return { contact, actor: "requester" }
  return (await pageOfSignatory(ctx, contact)) === null ? null : { contact, actor: "page" }
}

/** Le geste d'un acteur donné : refus indistinct à tout autre. */
async function requireSide(ctx: ReadScope, contactId: Id<"pageContacts">, actor: PageContactActor): Promise<Doc<"pageContacts">> {
  const access = await participantOf(ctx, contactId)
  if (!access || access.actor !== actor) return notFound()
  return access.contact
}

/**
 * La prise de contact telle que l'ÉQUIPE VIVANTE de sa page la lit (signalement de son premier
 * message, IM-06 suite) : signataire vivant d'une page du réseau, jamais le demandeur lui-même, et
 * message encore servi à ce lecteur (ni retiré, ni déjà signalé par lui). `null` : refus indistinct.
 */
export async function teamReadablePageContactOrNull(ctx: Pick<QueryCtx, "db">, networkId: Id<"networks">, readerPersonId: Id<"persons">, contactId: Id<"pageContacts">): Promise<Doc<"pageContacts"> | null> {
  const contact = await ctx.db.get(contactId)
  if (!contact || contact.networkId !== networkId || contact.requesterPersonId === readerPersonId) return null
  const page = await ctx.db.get(contact.pageId)
  if (!page || page.networkId !== networkId || (await liveSignatoryRole(ctx, page, readerPersonId)) === null) return null
  return (await isServedTo(ctx, "diasporaPageContact", contact._id, readerPersonId)) ? contact : null
}

// ═══════════════════════════════════════════════════════════════
// Projections
// ═══════════════════════════════════════════════════════════════

/** Le demandeur vu par l'équipe de la page (consentement explicite) : nom publié, jamais une coordonnée. */
const requesterLabelValidator = v.object({ displayName: v.union(v.string(), v.null()), handle: v.union(v.string(), v.null()) })

const contactValidator = v.object({
  contactId: v.id("pageContacts"),
  pageId: v.id("pages"),
  status: pageContactStatusValidator,
  reason: pageContactReasonValidator,
  message: v.string(),
  /** Pour l'équipe seulement ; `null` dans la vue du demandeur. */
  requester: v.union(requesterLabelValidator, v.null()),
  /** Le motif fermé d'un refus, lisible des deux côtés ; jamais le nom de qui a décliné. */
  declineReason: v.union(pageContactDeclineReasonValidator, v.null()),
  closedBy: v.union(pageContactCloserValidator, v.null()),
  /** Les gestes ouverts à ce lecteur maintenant (calculés par le serveur). */
  actions: v.array(literals(PAGE_CONTACT_ACTIONS)),
  acceptedAt: v.union(v.number(), v.null()),
  createdAt: v.number(),
  updatedAt: v.number(),
})

export type PageContactDto = typeof contactValidator.type

async function project(ctx: ReadScope, contact: Doc<"pageContacts">, actor: PageContactActor): Promise<PageContactDto> {
  let requester: PageContactDto["requester"] = null
  if (actor === "page") {
    const person = await livePersonProfile(ctx, contact.requesterPersonId)
    requester = { displayName: person?.displayName ?? null, handle: person?.handle ?? null }
  }
  return {
    contactId: contact._id,
    pageId: contact.pageId,
    status: contact.status,
    reason: contact.reason,
    message: contact.message,
    requester,
    declineReason: contact.declineReason ?? null,
    closedBy: contact.closedBy ?? null,
    actions: availablePageContactActions(contact.status, actor),
    acceptedAt: contact.acceptedAt ?? null,
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  }
}

// ═══════════════════════════════════════════════════════════════
// Lectures
// ═══════════════════════════════════════════════════════════════

/**
 * L'entrée « Écrire » de la fiche d'une page, pour le lecteur : la page accueille-t-elle les prises
 * de contact, le lecteur est-il de son équipe, et sa dernière prise de contact avec elle (refus
 * compris, pour que le motif d'un refus se lise). Page illisible d'ici : `null` (refus indistinct).
 */
export const pageContactEntry = networkQuery({
  feature: "pages",
  minStatus: "en_attente",
  args: { pageId: v.id("pages") },
  returns: v.union(v.object({ accepts: v.boolean(), ownTeam: v.boolean(), contact: v.union(contactValidator, v.null()) }), v.null()),
  handler: async (ctx, { pageId }) => {
    assertDiasporaNetwork(ctx.network)
    const page = await readablePageOrNull(ctx, ctx.network, pageId, ctx.person._id)
    if (!page || page.networkId !== ctx.networkId) return null
    const latest = await ctx.db
      .query("pageContacts")
      .withIndex("by_network_and_requester_and_page_and_updatedAt", (q) => q.eq("networkId", ctx.networkId).eq("requesterPersonId", ctx.person._id).eq("pageId", page._id))
      .order("desc")
      .first()
    return {
      accepts: await pageAcceptsContacts(ctx, page),
      ownTeam: (await livePageTeamRole(ctx, page, ctx.person._id)) !== null,
      contact: latest ? await project(ctx, latest, "requester") : null,
    }
  },
})

/** Les prises de contact reçues par une page, toutes ou par état : pour ses signataires VIVANTS seulement. */
export const pageContactsForPage = networkQuery({
  feature: "pages",
  minStatus: "en_attente",
  args: { pageId: v.id("pages"), status: v.optional(pageContactStatusValidator), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(contactValidator),
  handler: async (ctx, args): Promise<PaginationResult<PageContactDto>> => {
    assertDiasporaNetwork(ctx.network)
    const page = await ctx.db.get(args.pageId)
    if (!page || page.networkId !== ctx.networkId || (await liveSignatoryRole(ctx, page, ctx.person._id)) === null) return notFound()
    const status = args.status
    const result =
      status === undefined
        ? await ctx.db
            .query("pageContacts")
            .withIndex("by_network_and_page_and_updatedAt", (q) => q.eq("networkId", ctx.networkId).eq("pageId", page._id))
            .order("desc")
            .paginate(boundedPage(args.paginationOpts))
        : await ctx.db
            .query("pageContacts")
            .withIndex("by_network_and_page_and_status_and_updatedAt", (q) => q.eq("networkId", ctx.networkId).eq("pageId", page._id).eq("status", status))
            .order("desc")
            .paginate(boundedPage(args.paginationOpts))
    const rows: PageContactDto[] = []
    for (const contact of result.page) {
      // Un premier message retiré par la modération (ou que ce lecteur a signalé) ne se sert plus à l'équipe.
      if (!(await isServedTo(ctx, "diasporaPageContact", contact._id, ctx.person._id))) continue
      rows.push(await project(ctx, contact, "page"))
    }
    return { ...result, page: rows }
  },
})

/** Le réglage d'accueil d'une page, pour son équipe vivante ; `canManage` pour ses administrateurs. */
export const pageContactSettings = networkQuery({
  feature: "pages",
  minStatus: "en_attente",
  args: { pageId: v.id("pages") },
  returns: v.object({ acceptsContacts: v.boolean(), trustAllows: v.boolean(), canManage: v.boolean() }),
  handler: async (ctx, { pageId }) => {
    assertDiasporaNetwork(ctx.network)
    const page = await ctx.db.get(pageId)
    if (!page || page.networkId !== ctx.networkId) return notFound()
    const role = await liveSignatoryRole(ctx, page, ctx.person._id)
    if (role === null) return notFound()
    return {
      acceptsContacts: (await settingsOf(ctx, page.networkId, page._id))?.acceptsContacts === true,
      trustAllows: pageContactsAllowedForTrust(page.trust),
      canManage: role === "admin",
    }
  },
})

// ═══════════════════════════════════════════════════════════════
// Écritures
// ═══════════════════════════════════════════════════════════════

/**
 * Écrire à une page : motif fermé, premier message en texte seul, consentement explicite à montrer
 * son nom publié à l'équipe. Aucune relation sociale créée ; une seule prise de contact en cours
 * par personne et par page ; la conversation ne s'ouvre qu'à l'acceptation par l'équipe.
 */
export const createPageContact = networkMutation({
  feature: "pages",
  minStatus: "declaree",
  args: {
    pageId: v.id("pages"),
    reason: v.string(),
    message: v.string(),
    shareIdentityWithPage: v.boolean(),
    idempotencyKey: v.string(),
  },
  returns: v.object({ contactId: v.id("pageContacts"), created: v.boolean() }),
  handler: async (ctx, args) => {
    assertDiasporaNetwork(ctx.network)
    await enforceRateLimit(ctx, "diaspora.pageContact.request", ctx.person._id)
    if (!isPageContactIdempotencyKey(args.idempotencyKey)) return fail("invalidArgument", { field: "idempotencyKey" })
    const draft = ruled(normalizePageContactDraft(args))
    const fingerprint = pageContactFingerprint({ pageId: args.pageId, ...draft })
    // Rejeu AVANT les gardes de la page : la prise de contact déjà créée est la réponse.
    const replay = await ctx.db
      .query("pageContacts")
      .withIndex("by_network_and_requester_and_idempotencyKey", (q) => q.eq("networkId", ctx.networkId).eq("requesterPersonId", ctx.person._id).eq("idempotencyKey", args.idempotencyKey))
      .unique()
    if (replay) return replay.idempotencyFingerprint === fingerprint ? { contactId: replay._id, created: false } : refuseRule("page_contact_idempotency_conflict")
    if (!args.shareIdentityWithPage) return refuseRule("page_contact_consent_required")
    const page = await readablePageOrNull(ctx, ctx.network, args.pageId, ctx.person._id)
    if (!page || page.networkId !== ctx.networkId) return notFound()
    // RP-03 : tous les signataires vivants en blocage avec la personne, la page se tait comme retirée.
    await assertPageOpenTo(ctx, page, ctx.person._id)
    // Toute l'équipe vivante est partie liée, modérateur compris : on n'écrit pas à sa propre page.
    if ((await livePageTeamRole(ctx, page, ctx.person._id)) !== null) return refuseRule("page_contact_own_page")
    if (!(await pageAcceptsContacts(ctx, page))) return refuseRule("page_contact_closed")
    for (const status of PAGE_CONTACT_OPEN_STATUSES) {
      const open = await ctx.db
        .query("pageContacts")
        .withIndex("by_network_and_requester_and_page_and_status", (q) => q.eq("networkId", ctx.networkId).eq("requesterPersonId", ctx.person._id).eq("pageId", page._id).eq("status", status))
        .first()
      if (open) return refuseRule("page_contact_already_open")
    }
    const now = Date.now()
    // La conversation ne naît pas ici : elle s'ouvre à l'acceptation par l'équipe (phase `not_open`).
    const contactId = await ctx.db.insert("pageContacts", {
      networkId: ctx.networkId,
      pageId: page._id,
      requesterPersonId: ctx.person._id,
      reason: draft.reason,
      message: draft.message,
      status: "requested",
      identityConsentAt: now,
      idempotencyKey: args.idempotencyKey,
      idempotencyFingerprint: fingerprint,
      createdAt: now,
      updatedAt: now,
    })
    // L'équipe vivante de la page est avisée, sans motif, message ni nom du demandeur.
    await noticePageContactRequested(ctx, contactId)
    return { contactId, created: true }
  },
})

/** Le geste d'un acteur, admis dans l'état courant ; rend l'état suivant. */
function transition(contact: Doc<"pageContacts">, action: PageContactAction, actor: PageContactActor) {
  return ruled(checkPageContactTransition({ action, actor, status: contact.status }))
}

/** L'équipe ACCEPTE : la conversation s'ouvre (si la politique du réseau l'admet) ; la page y répond d'une seule voix. */
export const acceptPageContact = networkMutation({
  feature: "pages",
  args: { contactId: v.id("pageContacts") },
  returns: v.object({ threadId: v.union(v.id("contextualThreads"), v.null()) }),
  handler: async (ctx, { contactId }) => {
    assertDiasporaNetwork(ctx.network)
    await enforceRateLimit(ctx, "diaspora.pageContact.respond", ctx.person._id)
    const contact = await requireSide(ctx, contactId, "page")
    const status = transition(contact, "accept", "page")
    const now = Date.now()
    await ctx.db.patch(contact._id, { status, acceptedAt: now, updatedAt: now })
    // La conversation naît de l'acceptation ; politique fermée : « non ouvert », jamais un échec du geste.
    const opened = await openContextualConversation(ctx, conversationOf(contact._id))
    // Le demandeur est avisé, sans nom de signataire.
    await noticePageContactAnswered(ctx, contact._id, ctx.person._id)
    return { threadId: opened.opened ? opened.threadId : null }
  },
})

/** L'équipe DÉCLINE, par un motif fermé facultatif, dit au demandeur sans nom de signataire. */
export const declinePageContact = networkMutation({
  feature: "pages",
  args: { contactId: v.id("pageContacts"), reason: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    assertDiasporaNetwork(ctx.network)
    await enforceRateLimit(ctx, "diaspora.pageContact.respond", ctx.person._id)
    const contact = await requireSide(ctx, args.contactId, "page")
    const status = transition(contact, "decline", "page")
    const reason = ruled(parsePageContactDeclineReason(args.reason))
    const now = Date.now()
    await ctx.db.patch(contact._id, { status, declinedAt: now, ...(reason !== null ? { declineReason: reason } : {}), updatedAt: now })
    await syncContextualConversation(ctx, conversationOf(contact._id))
    // Le demandeur est avisé ; le motif fermé se lit sur la fiche, jamais dans l'avis.
    await noticePageContactAnswered(ctx, contact._id, ctx.person._id)
    return null
  },
})

/** Le demandeur RETIRE sa prise de contact tant que l'équipe n'a pas répondu. */
export const withdrawPageContact = networkMutation({
  feature: "pages",
  minStatus: "en_attente",
  args: { contactId: v.id("pageContacts") },
  returns: v.null(),
  handler: async (ctx, { contactId }) => {
    assertDiasporaNetwork(ctx.network)
    await enforceRateLimit(ctx, "diaspora.pageContact.request", ctx.person._id)
    const contact = await requireSide(ctx, contactId, "requester")
    const status = transition(contact, "withdraw", "requester")
    const now = Date.now()
    await ctx.db.patch(contact._id, { status, closedBy: "requester", closedAt: now, updatedAt: now })
    await syncContextualConversation(ctx, conversationOf(contact._id))
    return null
  },
})

/** L'un ou l'autre côté CLÔT une prise de contact acceptée : la conversation passe en lecture seule. */
export const closePageContact = networkMutation({
  feature: "pages",
  minStatus: "en_attente",
  args: { contactId: v.id("pageContacts") },
  returns: v.null(),
  handler: async (ctx, { contactId }) => {
    assertDiasporaNetwork(ctx.network)
    const access = await participantOf(ctx, contactId)
    if (!access) return notFound()
    await enforceRateLimit(ctx, access.actor === "page" ? "diaspora.pageContact.respond" : "diaspora.pageContact.request", ctx.person._id)
    const status = transition(access.contact, "close", access.actor)
    const now = Date.now()
    await ctx.db.patch(access.contact._id, { status, closedBy: access.actor, closedAt: now, updatedAt: now })
    await syncContextualConversation(ctx, conversationOf(access.contact._id))
    return null
  },
})

/**
 * Accueillir ou non les prises de contact : geste d'un ADMINISTRATEUR vivant de la page. L'ouvrir
 * exige une page vérifiée ou officielle (décision 3 du plan 04) ; la fermer est toujours possible et
 * ne retire rien des prises de contact déjà reçues.
 */
export const setPageContactSettings = networkMutation({
  feature: "pages",
  args: { pageId: v.id("pages"), acceptsContacts: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    assertDiasporaNetwork(ctx.network)
    await enforceRateLimit(ctx, "diaspora.pageContact.respond", ctx.person._id)
    const page = await ctx.db.get(args.pageId)
    if (!page || page.networkId !== ctx.networkId || page.status !== "active") return notFound()
    if ((await liveSignatoryRole(ctx, page, ctx.person._id)) !== "admin") return fail("pageRoleRequired")
    if (args.acceptsContacts && !pageContactsAllowedForTrust(page.trust)) return refuseRule("page_contact_trust_required")
    const now = Date.now()
    const current = await settingsOf(ctx, ctx.networkId, page._id)
    if (current) await ctx.db.patch(current._id, { acceptsContacts: args.acceptsContacts, updatedAt: now })
    else await ctx.db.insert("pageContactSettings", { networkId: ctx.networkId, pageId: page._id, acceptsContacts: args.acceptsContacts, updatedAt: now })
    return null
  },
})
