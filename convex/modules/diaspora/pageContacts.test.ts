// @vitest-environment edge-runtime
/**
 * IM-06 — prise de contact avec une page DIASPORA.GA (nature `diasporaPageContact`, ADR-0046) :
 * vraies sessions, réglage d'accueil, une seule en cours, idempotence, refus indistinct d'un tiers,
 * acceptation qui ouvre la conversation en voix de page, refus motivé, retrait, clôture.
 * IM-06 suite : avis neutres à l'équipe vivante et au demandeur ; signalement du premier message.
 */
import { engineErrorAppRule, engineErrorCode } from "@antsia/social-contracts/errors"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { createTestSession, joinDeclaredDiasporaFixture, openNetworkFeatures, testConvex } from "../../test.setup"

type T = ReturnType<typeof testConvex>
const DAY = 24 * 60 * 60_000
const NOW = Date.UTC(2026, 10, 30, 10)
const SESSION_END = NOW + 30 * DAY
const PC = api.modules.diaspora.pageContacts
const THREADS = api.modules.contextualMessaging.threads
const MESSAGES = api.modules.contextualMessaging.messages
const KEY = "5f0c3b8e-2a41-4d7e-9c13-6e2b8a4f1d77"
const OTHER_KEY = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"
const PAGE_OPTS = { numItems: 20, cursor: null }
const BELL = api.modules.notifications.bell
const CASES = api.modules.moderation.cases
const PREVIEW = api.modules.moderation.reviewProjection.preview

beforeEach(() => {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function member(t: T, networkId: Id<"networks">, handle: string, displayName: string) {
  const subject = `auth-${handle}`
  const sessionId = await createTestSession(t, subject, SESSION_END)
  const as = t.withIdentity({ subject, sessionId })
  const personId = await as.mutation(api.modules.people.persons.ensureMyPerson, {})
  await as.mutation(api.modules.people.consents.recordConsent, { purpose: "social_profile", origin: "onboarding" })
  await as.mutation(api.modules.people.profile.publishMyProfile, { handle, displayName })
  await t.run(async (ctx) => {
    await ctx.db.insert("identityLinks", { personId, provider: "idn", subject: `idn-${personId}`, loa: 2, nationality: "GA", linkedAt: NOW })
  })
  await joinDeclaredDiasporaFixture(as, { networkId, facet: { countryOfResidence: "FR", city: "Paris" } })
  return { as, personId }
}

async function page(t: T, networkId: Id<"networks">, adminPersonId: Id<"persons">, trust: "verified" | "community" = "verified") {
  return await t.run(async (ctx) => {
    const pageId = await ctx.db.insert("pages", {
      networkId, handle: "association-test", name: "Association de test", ownerKind: "association", trust, trustRank: trust === "verified" ? 1 : 0,
      country: "FR", visibility: "network", onRoot: false, status: "active", searchText: "association de test", createdAt: NOW, updatedAt: NOW,
    })
    await ctx.db.insert("pageSignatories", { networkId, pageId, personId: adminPersonId, role: "admin", acceptedAt: NOW, createdAt: NOW, updatedAt: NOW })
    return pageId
  })
}

async function fixture(options: { trust?: "verified" | "community"; openPolicy?: boolean } = {}) {
  const t = testConvex()
  await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
  const { network: networkId } = await t.mutation(internal.modules.diaspora.seed.run, { confirmNonProduction: SEED_CONFIRMATION })
  await openNetworkFeatures(t, networkId)
  const requester = await member(t, networkId, "awa", "Awa MOUSSAVOU")
  const admin = await member(t, networkId, "nadia", "Nadia OBAME")
  const outsider = await member(t, networkId, "tiers", "Paul NDONG")
  const pageId = await page(t, networkId, admin.personId, options.trust ?? "verified")
  if (options.openPolicy !== false) {
    await t.run(async (ctx) => {
      await ctx.db.insert("contextualPolicies", { networkId, kind: "diasporaPageContact", enabled: true, updatedAt: NOW })
    })
  }
  return { t, networkId, requester, admin, outsider, pageId }
}

type Fixture = Awaited<ReturnType<typeof fixture>>

function sendArgs(f: Fixture, overrides: Partial<{ reason: string; message: string; shareIdentityWithPage: boolean; idempotencyKey: string }> = {}) {
  return { networkId: f.networkId, pageId: f.pageId, reason: "membership", message: "Bonjour, je voudrais adhérer à l'association.", shareIdentityWithPage: true, idempotencyKey: KEY, ...overrides }
}

async function openToContacts(f: Fixture) {
  await f.admin.as.mutation(PC.setPageContactSettings, { networkId: f.networkId, pageId: f.pageId, acceptsContacts: true })
}

async function codeOf(promise: Promise<unknown>) {
  try { await promise } catch (error) { return engineErrorAppRule(error)?.appRule ?? engineErrorCode(error) }
  return null
}

// Deux fixtures et la conversation par test : délai large sous une machine chargée (premier test : chargement des modules).
describe("prise de contact avec une page (IM-06)", { timeout: 120_000 }, () => {
  it("fermée par défaut : aucun envoi tant que la page n'accueille pas les prises de contact", async () => {
    const f = await fixture()
    const entry = await f.requester.as.query(PC.pageContactEntry, { networkId: f.networkId, pageId: f.pageId })
    expect(entry).toEqual({ accepts: false, ownTeam: false, contact: null })
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f)))).toBe("page_contact_closed")
  })

  it("seule une page vérifiée ou officielle ouvre l'accueil ; seul un administrateur le règle", async () => {
    const community = await fixture({ trust: "community" })
    expect(await codeOf(community.admin.as.mutation(PC.setPageContactSettings, { networkId: community.networkId, pageId: community.pageId, acceptsContacts: true }))).toBe("page_contact_trust_required")
    const f = await fixture()
    expect(await codeOf(f.outsider.as.mutation(PC.setPageContactSettings, { networkId: f.networkId, pageId: f.pageId, acceptsContacts: true }))).toBe("pageRoleRequired")
    await openToContacts(f)
    expect(await f.admin.as.query(PC.pageContactSettings, { networkId: f.networkId, pageId: f.pageId })).toEqual({ acceptsContacts: true, trustAllows: true, canManage: true })
    expect(await codeOf(f.outsider.as.query(PC.pageContactSettings, { networkId: f.networkId, pageId: f.pageId }))).toBe("notFound")
  })

  it("envoi : consentement exigé, idempotent, une seule prise de contact en cours, pas à sa propre page", async () => {
    const f = await fixture()
    await openToContacts(f)
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f, { shareIdentityWithPage: false })))).toBe("page_contact_consent_required")
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f, { message: "Écrivez-moi à awa@example.org" })))).toBe("page_contact_contact_forbidden")
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f, { reason: "spam" })))).toBe("page_contact_reason_invalid")
    const first = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    expect(first.created).toBe(true)
    // Même clé, même corps : la même prise de contact ; même clé, autre corps : conflit.
    expect(await f.requester.as.mutation(PC.createPageContact, sendArgs(f))).toEqual({ contactId: first.contactId, created: false })
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f, { message: "Autre message" })))).toBe("page_contact_idempotency_conflict")
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f, { idempotencyKey: OTHER_KEY })))).toBe("page_contact_already_open")
    expect(await codeOf(f.admin.as.mutation(PC.createPageContact, sendArgs(f, { idempotencyKey: OTHER_KEY })))).toBe("page_contact_own_page")
    // Aucune conversation avant l'acceptation ; aucune relation sociale créée.
    const trace = await f.t.run(async (ctx) => ({
      threads: (await ctx.db.query("contextualThreads").take(10)).length,
      connections: (await ctx.db.query("connections").take(10)).length,
      follows: (await ctx.db.query("follows").take(10)).length,
    }))
    expect(trace).toEqual({ threads: 0, connections: 0, follows: 0 })
  })

  it("un tiers ne lit rien et ne décide rien : refus indistinct", async () => {
    const f = await fixture()
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    expect(await codeOf(f.outsider.as.query(PC.pageContactsForPage, { networkId: f.networkId, pageId: f.pageId, paginationOpts: PAGE_OPTS }))).toBe("notFound")
    expect(await codeOf(f.outsider.as.mutation(PC.acceptPageContact, { networkId: f.networkId, contactId }))).toBe("notFound")
    expect(await codeOf(f.outsider.as.mutation(PC.withdrawPageContact, { networkId: f.networkId, contactId }))).toBe("notFound")
    // Le demandeur n'accepte pas sa propre prise de contact.
    expect(await codeOf(f.requester.as.mutation(PC.acceptPageContact, { networkId: f.networkId, contactId }))).toBe("notFound")
    const entry = await f.outsider.as.query(PC.pageContactEntry, { networkId: f.networkId, pageId: f.pageId })
    expect(entry?.contact).toBeNull()
  })

  it("acceptée : la conversation s'ouvre, la page répond d'une seule voix, sans nom de signataire", async () => {
    const f = await fixture()
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    const team = await f.admin.as.query(PC.pageContactsForPage, { networkId: f.networkId, pageId: f.pageId, paginationOpts: PAGE_OPTS })
    expect(team.page).toHaveLength(1)
    expect(team.page[0]).toMatchObject({ contactId, status: "requested", reason: "membership", requester: { displayName: "Awa MOUSSAVOU", handle: "awa" }, actions: ["accept", "decline"] })
    const { threadId } = await f.admin.as.mutation(PC.acceptPageContact, { networkId: f.networkId, contactId })
    expect(threadId).not.toBeNull()
    const thread = await f.requester.as.query(THREADS.findForObject, { networkId: f.networkId, context: { kind: "diasporaPageContact", id: contactId } })
    expect(thread?.threadId).toBe(threadId)
    expect(thread?.state.kind).toBe("open")
    await f.admin.as.mutation(MESSAGES.send, { networkId: f.networkId, threadId: threadId as Id<"contextualThreads">, text: "Bienvenue, voici comment adhérer.", idempotencyKey: "reponse-page-0001" })
    const messages = await f.requester.as.query(MESSAGES.paginateMessages, { networkId: f.networkId, threadId: threadId as Id<"contextualThreads">, paginationOpts: PAGE_OPTS })
    expect(messages.page).toHaveLength(1)
    expect(messages.page[0]?.voice).toBe("page")
    expect(JSON.stringify(messages.page[0])).not.toContain("Nadia")
    // Le demandeur voit l'acceptation sur la fiche ; plus d'envoi tant qu'elle est en cours.
    const entry = await f.requester.as.query(PC.pageContactEntry, { networkId: f.networkId, pageId: f.pageId })
    expect(entry?.contact).toMatchObject({ status: "accepted", requester: null, actions: ["close"] })
    expect(await codeOf(f.requester.as.mutation(PC.createPageContact, sendArgs(f, { idempotencyKey: OTHER_KEY })))).toBe("page_contact_already_open")
    // Clore : la conversation passe en lecture seule.
    await f.requester.as.mutation(PC.closePageContact, { networkId: f.networkId, contactId })
    const closed = await f.requester.as.query(THREADS.findForObject, { networkId: f.networkId, context: { kind: "diasporaPageContact", id: contactId } })
    expect(closed?.state.kind).toBe("read_only")
    expect(await codeOf(f.admin.as.mutation(PC.closePageContact, { networkId: f.networkId, contactId }))).toBe("page_contact_not_pending")
  })

  it("politique de la nature fermée dans le réseau : l'acceptation tient, aucune conversation ne s'ouvre", async () => {
    const f = await fixture({ openPolicy: false })
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    expect(await f.admin.as.mutation(PC.acceptPageContact, { networkId: f.networkId, contactId })).toEqual({ threadId: null })
    const threads = await f.t.run(async (ctx) => (await ctx.db.query("contextualThreads").take(10)).length)
    expect(threads).toBe(0)
  })

  it("déclinée : motif fermé lisible du demandeur, sans nom ; puis une nouvelle prise de contact est admise", async () => {
    const f = await fixture()
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    expect(await codeOf(f.admin.as.mutation(PC.declinePageContact, { networkId: f.networkId, contactId, reason: "parce que" }))).toBe("page_contact_decline_reason_invalid")
    await f.admin.as.mutation(PC.declinePageContact, { networkId: f.networkId, contactId, reason: "out_of_scope" })
    const entry = await f.requester.as.query(PC.pageContactEntry, { networkId: f.networkId, pageId: f.pageId })
    expect(entry?.contact).toMatchObject({ status: "declined", declineReason: "out_of_scope", actions: [] })
    expect(JSON.stringify(entry)).not.toContain("nadia")
    expect(await codeOf(f.admin.as.mutation(PC.acceptPageContact, { networkId: f.networkId, contactId }))).toBe("page_contact_not_pending")
    const again = await f.requester.as.mutation(PC.createPageContact, sendArgs(f, { idempotencyKey: OTHER_KEY }))
    expect(again.created).toBe(true)
  })

  it("retirée par le demandeur avant toute réponse : close, jamais ouverte", async () => {
    const f = await fixture()
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    await f.requester.as.mutation(PC.withdrawPageContact, { networkId: f.networkId, contactId })
    const row = await f.t.run(async (ctx) => await ctx.db.get(contactId))
    expect(row).toMatchObject({ status: "closed", closedBy: "requester" })
    expect(row?.acceptedAt).toBeUndefined()
    expect(await f.requester.as.query(THREADS.findForObject, { networkId: f.networkId, context: { kind: "diasporaPageContact", id: contactId } })).toBeNull()
  })
})

/** Les avis de prise de contact de la cloche d'une personne. */
async function contactNotices(f: Fixture, who: Fixture["admin"]) {
  return (await who.as.query(BELL.paginateNotifications, { networkId: f.networkId, paginationOpts: PAGE_OPTS })).page.filter((row) => row.kind.startsWith("page_contact_"))
}

/** Une modératrice du réseau (rôle posé sur son adhésion), pour trancher un signalement. */
async function networkModerator(f: Fixture) {
  const moderator = await member(f.t, f.networkId, "moderatrice", "Rose MBOUMBA")
  await f.t.run(async (ctx) => {
    const row = await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", f.networkId).eq("personId", moderator.personId)).unique()
    if (!row) throw new Error("Adhésion de fixture absente")
    await ctx.db.patch(row._id, { role: "network_moderator" })
  })
  return moderator
}

describe("prise de contact — avis et signalement (IM-06 suite)", { timeout: 120_000 }, () => {
  it("l'équipe vivante est avisée de l'arrivée, le demandeur de l'acceptation : sans motif, message ni nom ; rien au tiers ni au demandeur pour son propre envoi", async () => {
    const f = await fixture()
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    // Rejouer l'envoi n'avise pas une seconde fois.
    await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    const team = await contactNotices(f, f.admin)
    expect(team).toHaveLength(1)
    expect(team[0]).toMatchObject({ kind: "page_contact_received", actor: null, subject: null, serviceNotice: { audience: "provider", requestId: null, pageHandle: "association-test" } })
    for (const secret of ["adhérer", "membership", "Awa", "awa"]) expect(JSON.stringify(team[0])).not.toContain(secret)
    expect(await contactNotices(f, f.requester)).toEqual([])
    expect(await contactNotices(f, f.outsider)).toEqual([])
    // La destination typée : l'équipe ouvre l'onglet « Prises de contact » de la page (sujet générique).
    const rows = await f.t.run(async (ctx) => (await ctx.db.query("notifications").take(50)).filter((row) => row.kind.startsWith("page_contact_")))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ recipientPersonId: f.admin.personId, subjectPageContactId: contactId })
    expect(rows[0]?.actorPersonId).toBeUndefined()

    await f.admin.as.mutation(PC.acceptPageContact, { networkId: f.networkId, contactId })
    const mine = await contactNotices(f, f.requester)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ kind: "page_contact_accepted", actor: null, serviceNotice: { audience: "requester", requestId: null, pageHandle: "association-test" } })
    expect(JSON.stringify(mine[0])).not.toContain("Nadia")
    expect(JSON.stringify(mine[0])).not.toContain("nadia")
    // L'équipe n'est pas avisée de son propre geste.
    expect((await contactNotices(f, f.admin)).map((row) => row.kind)).toEqual(["page_contact_received"])
  })

  it("déclinée : le demandeur est avisé une fois, sans le motif ; un ancien signataire ne lit plus l'avis d'arrivée", async () => {
    const f = await fixture()
    await openToContacts(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    await f.admin.as.mutation(PC.declinePageContact, { networkId: f.networkId, contactId, reason: "out_of_scope" })
    const mine = await contactNotices(f, f.requester)
    expect(mine.map((row) => row.kind)).toEqual(["page_contact_declined"])
    expect(JSON.stringify(mine[0])).not.toContain("out_of_scope")
    // Le signataire retiré de l'équipe ne voit plus l'avis d'arrivée (relu à la lecture de la cloche).
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("pageSignatories").withIndex("by_page_person", (q) => q.eq("pageId", f.pageId).eq("personId", f.admin.personId)).first()
      if (row) await ctx.db.delete(row._id)
    })
    expect((await contactNotices(f, f.admin))[0]?.serviceNotice ?? null).toBeNull()
  })

  it("signalement : l'équipe signale le premier message ; la modération en lit un extrait borné, et le retrait décline la prise de contact en attente", async () => {
    const f = await fixture()
    await openToContacts(f)
    const moderator = await networkModerator(f)
    const { contactId } = await f.requester.as.mutation(PC.createPageContact, sendArgs(f))
    const target = { kind: "diasporaPageContact" as const, id: contactId }
    // Ni le demandeur ni un tiers ne signalent ce message : refus indistinct.
    expect(await codeOf(f.outsider.as.mutation(CASES.report, { networkId: f.networkId, target, reason: "harassment" }))).toBe("notFound")
    expect(await codeOf(f.requester.as.mutation(CASES.report, { networkId: f.networkId, target, reason: "harassment" }))).toBe("notFound")
    const { reportId } = await f.admin.as.mutation(CASES.report, { networkId: f.networkId, target, reason: "harassment" })
    const report = await f.t.run(async (ctx) => await ctx.db.get(reportId))
    expect(report).toMatchObject({ targetKind: "diasporaPageContact", ownerPersonId: f.requester.personId })
    const preview = await moderator.as.query(PREVIEW, { networkId: f.networkId, reportId })
    expect(preview).toMatchObject({ kind: "diasporaPageContact", available: true, title: null, body: "Bonjour, je voudrais adhérer à l'association." })
    expect(JSON.stringify(preview)).not.toContain("Awa")
    await moderator.as.mutation(CASES.decide, { networkId: f.networkId, reportId, decision: "actioned", reason: "Retrait après examen contradictoire.", sanctions: [] })
    const row = await f.t.run(async (ctx) => await ctx.db.get(contactId))
    expect(row?.status).toBe("declined")
    expect(row?.declineReason).toBeUndefined()
    expect((await f.admin.as.query(PC.pageContactsForPage, { networkId: f.networkId, pageId: f.pageId, paginationOpts: PAGE_OPTS })).page).toEqual([])
  })
})
