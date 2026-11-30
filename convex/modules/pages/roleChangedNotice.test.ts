// @vitest-environment edge-runtime
/**
 * AS-10 (antsia#184) — l'avis `page_role_changed` : la personne dont le rôle change dans l'équipe
 * d'une page (membre DÉJÀ accepté) en est avisée par la porte unique, quelle que soit la porte du
 * geste — habilitation par un administrateur de la page (nommé), console (sans acteur), secours ;
 * la revendication validée est éprouvée dans `claims.test.ts`.
 *
 *  · promotion et rétrogradation sonnent ; UNE ligne par page, qui dit le DERNIER changement ;
 *  · jamais à l'auteur du geste, nommé ou non ; jamais pour une invitation en attente (elle garde
 *    sa propre cloche) ;
 *  · la ligne ne stocke ni nom de page ni rôle : la cloche relit la page et le rôle ACTUEL, et se
 *    tait (ni carte, ni rôle, ni destination) quand la personne a quitté l'équipe.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { createTestOperatorProof, testConvex } from "../../test.setup"
import { notificationStillVisible } from "../notifications/policy"

type T = ReturnType<typeof testConvex>
type Person = { as: ReturnType<T["withIdentity"]>; personId: Id<"persons">; handle: string }

const SIG = api.modules.pages.signatories
const ADMIN = api.modules.pages.admin
const BELL = api.modules.notifications.bell
const FIRST = { numItems: 20, cursor: null }

beforeEach(() => {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210")
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 10, 30, 10, 0, 0))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function enter(t: T, rootId: Id<"networks">, handle: string, displayName: string): Promise<Person> {
  vi.setSystemTime(Date.now() + 1000)
  const as = t.withIdentity({ subject: `auth-role-${handle}` })
  const personId = await as.mutation(api.modules.people.persons.ensureMyPerson, {})
  await as.mutation(api.modules.people.consents.recordConsent, { purpose: "social_profile", origin: "onboarding" })
  await as.mutation(api.modules.people.profile.publishMyProfile, { handle, displayName })
  await as.mutation(api.modules.people.memberships.joinNetwork, { networkId: rootId })
  return { as, personId, handle }
}

async function makeOperator(t: T, person: Person): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("operators", { personId: person.personId, role: "platform_admin", grantedAt: 1 })
  })
  await createTestOperatorProof(t, person.as, person.personId)
}

/** Une association de la racine : une administratrice, un éditeur, une modératrice, tous acceptés. */
async function fixture() {
  const t = testConvex()
  const { root } = await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
  const admin = await enter(t, root, "awa-role", "Awa NZIGOU")
  const editor = await enter(t, root, "jean-role", "Jean-Rémy MBA")
  const moderator = await enter(t, root, "lea-role", "Léa OBAME")
  const handle = "amicale-role-recette"
  const pageId = await t.run(async (ctx) => {
    const now = Date.now()
    const pageId = await ctx.db.insert("pages", {
      networkId: root, handle, name: "Amicale de recette", ownerKind: "association", trust: "community", trustRank: 0,
      visibility: "network", onRoot: true, status: "active", searchText: "amicale recette", createdAt: now, updatedAt: now,
    })
    for (const [person, role] of [[admin, "admin"], [editor, "signatory"], [moderator, "moderator"]] as const) {
      await ctx.db.insert("pageSignatories", { networkId: root, pageId, personId: person.personId, role, authorityRevision: 0, acceptedAt: now, createdAt: now, updatedAt: now })
    }
    return pageId
  })
  return { t, root, pageId, handle, admin, editor, moderator }
}

/** Les avis de changement de rôle de la cloche d'une personne. */
async function roleNotices(person: Person, root: Id<"networks">) {
  return (await person.as.query(BELL.paginateNotifications, { networkId: root, paginationOpts: FIRST })).page.filter((row) => row.kind === "page_role_changed")
}

describe("AS-10 — avis de changement de rôle dans l'équipe d'une page (antsia#184)", () => {
  it("promotion par l'administratrice : la modératrice est avisée, l'administratrice nommée, la page et le rôle relus", async () => {
    const { root, pageId, handle, admin, moderator } = await fixture()
    expect(await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: moderator.handle, role: "admin" })).toMatchObject({ role: "admin", invited: false })
    const notices = await roleNotices(moderator, root)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      actor: { personId: admin.personId, handle: admin.handle }, pageRole: "admin", readAt: null,
      subject: { kind: "page", id: pageId }, page: { pageId, handle, name: "Amicale de recette" }, target: { kind: "page", pageId, pageHandle: handle },
    })
    // Jamais à l'autrice du geste.
    expect(await roleNotices(admin, root)).toEqual([])
  })

  it("rétrogradation : l'éditeur devenu modérateur est avisé ; un nouveau geste RAFRAÎCHIT la même ligne, qui dit le dernier rôle", async () => {
    const { root, pageId, admin, editor } = await fixture()
    await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: editor.handle, role: "moderator" })
    const [first] = await roleNotices(editor, root)
    expect(first).toMatchObject({ pageRole: "moderator", actor: { personId: admin.personId } })
    await editor.as.mutation(BELL.markRead, { networkId: root, notificationId: first!.notificationId })
    vi.setSystemTime(Date.now() + 60_000)
    await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: editor.handle, role: "signatory" })
    const notices = await roleNotices(editor, root)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ notificationId: first!.notificationId, pageRole: "signatory", readAt: null })
    expect(notices[0]!.createdAt).toBeGreaterThan(first!.createdAt)
    // Rejouer le même rôle ne change rien et ne sonne pas.
    await editor.as.mutation(BELL.markRead, { networkId: root, notificationId: first!.notificationId })
    await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: editor.handle, role: "signatory" })
    expect((await roleNotices(editor, root))[0]?.readAt).not.toBeNull()
  })

  it("une invitation EN ATTENTE dont le rôle change garde sa propre cloche : aucun avis de changement de rôle", async () => {
    const { t, root, pageId, admin } = await fixture()
    const guest = await enter(t, root, "paul-role", "Paul ONDO")
    await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: guest.handle, role: "moderator" })
    await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: guest.handle, role: "signatory" })
    const bell = (await guest.as.query(BELL.paginateNotifications, { networkId: root, paginationOpts: FIRST })).page
    expect(bell.map((row) => row.kind)).toEqual(["page_signatory_invite"])
  })

  it("console : la promotion d'un membre accepté sonne SANS acteur ; l'opératrice qui se promeut elle-même n'est pas avisée", async () => {
    const { t, root, pageId, editor, moderator } = await fixture()
    await makeOperator(t, moderator)
    expect(await moderator.as.mutation(ADMIN.grantPageAdmin, { pageId, personId: editor.personId, reason: "Transmission décidée par le bureau." })).toEqual({ invited: false })
    expect(await roleNotices(editor, root)).toMatchObject([{ actor: null, pageRole: "admin" }])
    // Son propre geste, même quand la décision ne se nomme pas : rien ne sonne chez elle.
    expect(await moderator.as.mutation(ADMIN.grantPageAdmin, { pageId, personId: moderator.personId, reason: "Reprise de la page par la console." })).toEqual({ invited: false })
    expect(await roleNotices(moderator, root)).toEqual([])
  })

  it("secours : le membre accepté promu administrateur d'une page sans administrateur vivant est avisé, sans acteur", async () => {
    const { t, root, pageId, admin, editor } = await fixture()
    const operator = await enter(t, root, "ines-role", "Inès MOUSSAVOU")
    await makeOperator(t, operator)
    // L'administratrice a quitté le réseau : la page n'a plus d'administrateur vivant.
    await t.run(async (ctx) => {
      const membership = await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", root).eq("personId", admin.personId)).unique()
      await ctx.db.patch(membership!._id, { status: "partie" })
    })
    expect(await operator.as.mutation(ADMIN.grantRescuePageAdmin, { pageId, personId: editor.personId, reason: "Page abandonnée, reprise par l'éditeur." })).toEqual({ invited: false })
    expect(await roleNotices(editor, root)).toMatchObject([{ actor: null, pageRole: "admin" }])
  })

  it("parti de l'équipe : la ligne reste, sans carte, sans rôle ni destination ; elle ne se transporte plus", async () => {
    const { t, root, pageId, admin, moderator } = await fixture()
    await admin.as.mutation(SIG.grantPageRole, { networkId: root, pageId, handle: moderator.handle, role: "signatory" })
    await moderator.as.mutation(SIG.revokePageRole, { networkId: root, pageId, personId: moderator.personId })
    const [notice] = await roleNotices(moderator, root)
    expect(notice).toMatchObject({ pageRole: null, page: null, target: null })
    const visible = await t.run(async (ctx) => {
      const row = await ctx.db.get(notice!.notificationId)
      return row ? await notificationStillVisible(ctx, row) : null
    })
    expect(visible).toBe(false)
  })
})
