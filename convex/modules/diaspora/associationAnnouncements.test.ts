// @vitest-environment edge-runtime
/**
 * AS-09 (antsia#179) — l'annonce d'une association à ses adhérents : la porte de tranche publie
 * dans le groupe puis prévient, par lots bornés, chaque adhérent ENTRÉ dans le groupe.
 *
 *  · une annonce sonne chez deux adhérents du groupe, pas chez un abonné de la page ni chez son
 *    auteur ; l'avis est du système : sans acteur, sans titre ni contenu ;
 *  · réservée aux responsables vivants (signataires) : un adhérent, un modérateur de la page sont
 *    refusés de la même façon qu'un tiers ;
 *  · deux annonces par semaine et par association ; rejouer une clé ne prévient pas de nouveau ;
 *  · un adhérent parti ne lit plus l'avis (ni carte, ni destination, ni transport) ; une annonce
 *    retenue par la relecture ne prévient personne ;
 *  · NP-14 (sourdine par association) : l'adhérent qui coupe les annonces de l'association n'en
 *    reçoit plus, les autres oui ; ses autres avis sociaux et son adhésion au groupe restent.
 */
import { engineErrorAppRule, engineErrorCode } from "@antsia/social-contracts/errors"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { joinDeclaredDiasporaFixture, openNetworkFeatures, testConvex } from "../../test.setup"
import { notifyPerson } from "../notifications/notify"
import { notificationStillVisible } from "../notifications/policy"

type T = ReturnType<typeof testConvex>
const NOW = Date.UTC(2026, 10, 30, 10)
const DAY = 86_400_000
const GROUPS = api.modules.diaspora.associationGroups
const ANNOUNCE = api.modules.diaspora.associationAnnouncements
const ASSOCIATIONS = api.modules.diaspora.associations
const THEMATIC = api.modules.thematicGroups.thematicGroups
const BELL = api.modules.notifications.bell
const FIRST = { cursor: null, numItems: 20 }
const BODY = "Assemblée générale samedi à 15 h : ordre du jour dans le groupe."

beforeEach(() => {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210")
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

async function codeOf(promise: Promise<unknown>) {
  try { await promise } catch (error) { return engineErrorAppRule(error)?.appRule ?? engineErrorCode(error) }
  return null
}

async function person(t: T, networkId: Id<"networks">, handle: string, displayName: string) {
  const as = t.withIdentity({ subject: `association-annonce-${handle}` })
  const personId = await as.mutation(api.modules.people.persons.ensureMyPerson, {})
  await as.mutation(api.modules.people.consents.recordConsent, { purpose: "social_profile", origin: "onboarding" })
  await as.mutation(api.modules.people.profile.publishMyProfile, { handle, displayName })
  await t.run(async (ctx) => { await ctx.db.insert("identityLinks", { personId, provider: "idn", subject: `annonce-idn-${personId}`, loa: 2, nationality: "GA", linkedAt: NOW }) })
  await joinDeclaredDiasporaFixture(as, { networkId, facet: { countryOfResidence: "FR", city: "Lyon" } })
  return { as, personId, handle }
}

/** Une association : administratrice, éditeur, modératrice de la page ; deux adhérents entrés dans le groupe ; une abonnée de la page hors du groupe. */
async function fixture() {
  const t = testConvex()
  await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
  const { network: networkId } = await t.mutation(internal.modules.diaspora.seed.run, { confirmNonProduction: SEED_CONFIRMATION })
  await openNetworkFeatures(t, networkId)
  const admin = await person(t, networkId, "annonce-admin", "Awa NDONG")
  const editor = await person(t, networkId, "annonce-editeur", "Jean-Rémy MBA")
  const moderator = await person(t, networkId, "annonce-moderatrice", "Nadia OGOUÉ")
  const first = await person(t, networkId, "annonce-adherent", "Paul ONDO")
  const second = await person(t, networkId, "annonce-adherente", "Léa OBAME")
  const follower = await person(t, networkId, "annonce-abonnee", "Rose MBOUMBA")
  const handle = "amicale-annonces"
  const pageId = await t.run(async (ctx) => {
    const pageId = await ctx.db.insert("pages", {
      networkId, handle, name: "Amicale des Gabonais de Lyon", ownerKind: "association", trust: "community", trustRank: 0,
      visibility: "network", onRoot: false, status: "active", searchText: "amicale lyon", createdAt: NOW, updatedAt: NOW,
    })
    for (const [member, role] of [[admin, "admin"], [editor, "signatory"], [moderator, "moderator"]] as const) {
      await ctx.db.insert("pageSignatories", { networkId, pageId, personId: member.personId, role, acceptedAt: NOW, createdAt: NOW, updatedAt: NOW })
    }
    return pageId
  })
  const { groupId } = await admin.as.mutation(GROUPS.createGroupForPage, { networkId, pageId, idempotencyKey: "groupe-annonces" })
  for (const member of [first, second, moderator]) {
    const request = await member.as.mutation(ASSOCIATIONS.requestAssociationMembership, { networkId, pageId })
    await admin.as.mutation(ASSOCIATIONS.decideAssociationMembership, { networkId, membershipId: request.membershipId, expectedVersion: request.version, decision: "accept" })
  }
  for (const member of [editor, first, second, moderator]) await member.as.mutation(THEMATIC.join, { networkId, groupId })
  await follower.as.mutation(api.modules.pages.pages.follow, { networkId, handle })
  return { t, networkId, pageId, handle, groupId, admin, editor, moderator, first, second, follower }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
type Person = Fixture["first"]

function announce(f: Fixture, who: Person, key: string) {
  return who.as.mutation(ANNOUNCE.announceToMembers, { networkId: f.networkId, groupId: f.groupId, body: BODY, idempotencyKey: key })
}
async function announcements(f: Fixture, who: Person) {
  return (await who.as.query(BELL.paginateNotifications, { networkId: f.networkId, paginationOpts: FIRST })).page.filter((row) => row.kind === "association_announcement")
}

describe("AS-09 — annonce aux adhérents (antsia#179)", () => {
  it("une annonce sonne chez deux adhérents du groupe, pas chez une abonnée de la page ni chez son autrice ; sans acteur ni contenu", async () => {
    const f = await fixture()
    expect(await f.admin.as.query(ANNOUNCE.announcementStanding, { networkId: f.networkId, groupId: f.groupId })).toEqual({ canAnnounce: true })
    const result = await announce(f, f.admin, "annonce-ag-1")
    expect(result).toMatchObject({ created: true, moderation: "published", announced: true })
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    for (const member of [f.first, f.second]) {
      const notices = await announcements(f, member)
      expect(notices).toHaveLength(1)
      expect(notices[0]).toMatchObject({
        actor: null, subject: { kind: "post", id: result.postId },
        page: { pageId: f.pageId, handle: f.handle, name: "Amicale des Gabonais de Lyon" }, target: { kind: "thematicGroup", groupId: f.groupId },
      })
      expect(JSON.stringify(notices[0])).not.toContain("Assemblée")
    }
    expect(await announcements(f, f.follower)).toEqual([])
    expect(await announcements(f, f.admin)).toEqual([])
    // L'annonce est une publication du groupe, lue par ses adhérents seulement.
    expect((await f.first.as.query(THEMATIC.groupWall, { networkId: f.networkId, groupId: f.groupId })).items.map((post) => post._id)).toContain(result.postId)
    // La ligne ne copie ni acteur, ni titre, ni corps.
    const rows = await f.t.run(async (ctx) => (await ctx.db.query("notifications").take(100)).filter((row) => row.kind === "association_announcement"))
    expect(rows).toHaveLength(4)
    for (const row of rows) expect(row.actorPersonId).toBeUndefined()
  })

  it("réservée aux responsables vivants : un adhérent et la modératrice de la page sont refusés comme un tiers ; l'éditeur annonce", async () => {
    const f = await fixture()
    for (const who of [f.first, f.moderator, f.follower]) {
      expect(await codeOf(announce(f, who, `annonce-refusee-${who.handle}`))).toBe("notFound")
      expect(await who.as.query(ANNOUNCE.announcementStanding, { networkId: f.networkId, groupId: f.groupId })).toEqual({ canAnnounce: false })
    }
    expect(await announce(f, f.editor, "annonce-editeur")).toMatchObject({ created: true, announced: true })
  })

  it("deux annonces par semaine et par association, quel que soit le responsable ; rejouer une clé ne prévient pas de nouveau", async () => {
    const f = await fixture()
    await announce(f, f.admin, "annonce-semaine-1")
    expect(await announce(f, f.admin, "annonce-semaine-1")).toMatchObject({ created: false, announced: true })
    await announce(f, f.editor, "annonce-semaine-2")
    expect(await codeOf(announce(f, f.editor, "annonce-semaine-3"))).toBe("rateLimited")
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await announcements(f, f.first)).toHaveLength(2)
    vi.setSystemTime(Date.now() + 4 * DAY)
    expect(await announce(f, f.editor, "annonce-semaine-3")).toMatchObject({ created: true, announced: true })
  })

  it("un adhérent parti du groupe ne lit plus l'avis : ni carte, ni destination, ni transport", async () => {
    const f = await fixture()
    await announce(f, f.admin, "annonce-depart")
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    await f.second.as.mutation(THEMATIC.leave, { networkId: f.networkId, groupId: f.groupId })
    const [notice] = await announcements(f, f.second)
    expect(notice).toMatchObject({ page: null, target: null })
    const visible = await f.t.run(async (ctx) => {
      const row = await ctx.db.get(notice!.notificationId)
      return row ? await notificationStillVisible(ctx, row) : null
    })
    expect(visible).toBe(false)
  })

  it("une annonce retenue par la relecture est publiée sans prévenir personne", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      await ctx.db.insert("moderationPolicies", { networkId: f.networkId, surface: "post", preReview: true, maxLinks: 20, maxWrites: 100, windowMs: 60_000, updatedAt: NOW })
    })
    expect(await announce(f, f.admin, "annonce-relue")).toMatchObject({ created: true, moderation: "pending_review", announced: false })
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await announcements(f, f.first)).toEqual([])
  })

  it("NP-14 — l'adhérent qui coupe les annonces de l'association n'en reçoit plus, les autres oui ; rétablir rend les suivantes", async () => {
    const f = await fixture()
    const mute = (who: Person, muted: boolean) => who.as.mutation(ANNOUNCE.setAnnouncementMute, { networkId: f.networkId, pageId: f.pageId, muted })
    expect(await f.first.as.query(ANNOUNCE.announcementMute, { networkId: f.networkId, groupId: f.groupId })).toEqual({ canMute: true, muted: false })
    // Une abonnée de la page hors du groupe n'a rien à couper.
    expect(await f.follower.as.query(ANNOUNCE.announcementMute, { networkId: f.networkId, groupId: f.groupId })).toEqual({ canMute: false, muted: false })
    expect(await mute(f.first, true)).toEqual({ muted: true })
    expect(await mute(f.first, true)).toEqual({ muted: true })
    expect(await f.first.as.query(ANNOUNCE.announcementMute, { networkId: f.networkId, groupId: f.groupId })).toEqual({ canMute: true, muted: true })
    const listed = await f.first.as.query(ANNOUNCE.myAnnouncementMutes, { networkId: f.networkId, paginationOpts: FIRST })
    expect(listed.page).toHaveLength(1)
    expect(listed.page[0]).toMatchObject({ pageId: f.pageId, page: { pageId: f.pageId, handle: f.handle, name: "Amicale des Gabonais de Lyon" } })
    // Une préférence par personne : l'adhérente voisine n'en voit rien.
    expect((await f.second.as.query(ANNOUNCE.myAnnouncementMutes, { networkId: f.networkId, paginationOpts: FIRST })).page).toEqual([])

    await announce(f, f.admin, "annonce-sourdine-1")
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await announcements(f, f.first)).toEqual([])
    expect(await announcements(f, f.second)).toHaveLength(1)
    // L'adhésion au groupe reste : l'annonce se lit sur le mur.
    expect((await f.first.as.query(THEMATIC.groupWall, { networkId: f.networkId, groupId: f.groupId })).items).toHaveLength(1)
    // Les autres avis sociaux ne sont pas coupés.
    const other = await f.t.run(async (ctx) => await notifyPerson(ctx, { networkId: f.networkId, recipientPersonId: f.first.personId, actorPersonId: f.second.personId, kind: "new_follower" }))
    expect(other).not.toBeNull()

    expect(await mute(f.first, false)).toEqual({ muted: false })
    expect((await f.first.as.query(ANNOUNCE.myAnnouncementMutes, { networkId: f.networkId, paginationOpts: FIRST })).page).toEqual([])
    await announce(f, f.editor, "annonce-sourdine-2")
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await announcements(f, f.first)).toHaveLength(1)
    expect(await announcements(f, f.second)).toHaveLength(2)
  })

  it("NP-14 — couper exige une association lisible du réseau ; rétablir reste toujours possible", async () => {
    const f = await fixture()
    const other = await f.t.run(async (ctx) => await ctx.db.insert("pages", {
      networkId: f.networkId, handle: "entreprise-annonces", name: "Entreprise de test", ownerKind: "company", trust: "community", trustRank: 0,
      visibility: "network", onRoot: false, status: "active", searchText: "entreprise", createdAt: NOW, updatedAt: NOW,
    }))
    expect(await codeOf(f.first.as.mutation(ANNOUNCE.setAnnouncementMute, { networkId: f.networkId, pageId: other, muted: true }))).toBe("notFound")
    expect(await f.first.as.mutation(ANNOUNCE.setAnnouncementMute, { networkId: f.networkId, pageId: other, muted: false })).toEqual({ muted: false })
    const rows = await f.t.run(async (ctx) => await ctx.db.query("associationAnnouncementMutes").take(10))
    expect(rows).toEqual([])
  })
})
