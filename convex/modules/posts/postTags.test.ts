// @vitest-environment edge-runtime
/**
 * SD-12 — l'index des mots-dièse (`postTags`) suit la publication par chacun de ses chemins
 * d'écriture : parité entre `posts.tags` (publication indexable) et les lignes, aucune ligne
 * orpheline, rejeu sans effet. Le remplissage (`migrations:backfillPostTags`) rejoue le même
 * écrivain (`syncPostTags`) : il est prouvé ici sur une publication d'avant la table.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { testConvex } from "../../test.setup"
import { restoreTarget } from "../moderation/targets"
import { desiredPostTags, syncPostTags } from "./postTags"

type T = ReturnType<typeof testConvex>
type Member = { as: ReturnType<T["withIdentity"]>; personId: Id<"persons"> }
const POSTS = api.modules.posts.posts

beforeEach(() => vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210"))
afterEach(() => vi.unstubAllEnvs())

async function member(t: T, root: Id<"networks">, handle: string, closed?: Id<"networks">): Promise<Member> {
  const as = t.withIdentity({ subject: `sd12-${handle}` })
  const personId = await as.mutation(api.modules.people.persons.ensureMyPerson, {})
  await as.mutation(api.modules.people.consents.recordConsent, { purpose: "social_profile", origin: "onboarding" })
  await as.mutation(api.modules.people.profile.publishMyProfile, { handle, displayName: handle })
  await as.mutation(api.modules.people.memberships.joinNetwork, { networkId: root })
  if (closed) {
    await as.mutation(api.modules.people.memberships.joinNetwork, { networkId: closed, facet: { values: { countryOfResidence: "FR" }, visibilities: {} } })
    await t.run(async (ctx) => {
      const row = await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", closed).eq("personId", personId)).unique()
      if (row) await ctx.db.patch(row._id, { status: "declaree" })
    })
  }
  return { as, personId }
}

async function fixture() {
  const t = testConvex()
  const { root, testClosed } = await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
  return { t, root, closed: testClosed, author: await member(t, root, "auteur.sd12", testClosed) }
}

/** Les lignes d'une publication, sans leurs identifiants techniques, par mot. */
async function rowsOf(t: T, postId: Id<"posts">) {
  const rows = await t.run(async (ctx) => await ctx.db.query("postTags").withIndex("by_post", (q) => q.eq("postId", postId)).take(50))
  return rows.map(({ networkId, onRoot, tag, publishedAt }) => ({ networkId, onRoot, tag, publishedAt })).sort((a, b) => a.tag.localeCompare(b.tag))
}

/** La parité : les lignes écrites sont exactement l'état voulu de la publication relue. */
async function expectParity(t: T, postId: Id<"posts">) {
  const wanted = await t.run(async (ctx) => desiredPostTags(await ctx.db.get(postId)))
  expect(await rowsOf(t, postId)).toEqual(wanted.sort((a, b) => a.tag.localeCompare(b.tag)))
}

describe("SD-12 — l'index des mots-dièse suit la publication", () => {
  it("le contrôle interne compte une ligne manquante, un doublon ou un orphelin et ne les modifie pas", async () => {
    const { t, root, author } = await fixture()
    const sample = () => t.query(internal.migrations.checkPostTagSample, {})
    expect(await sample()).toEqual({ postsChecked: 0, rowsChecked: 0, mismatches: 0 })
    const { postId } = await author.as.mutation(POSTS.publish, { networkId: root, body: "#accueil #entraide" })
    expect(await sample()).toEqual({ postsChecked: 1, rowsChecked: 2, mismatches: 0 })
    await t.run(async (ctx) => {
      const row = await ctx.db.query("postTags").withIndex("by_post", (q) => q.eq("postId", postId)).first()
      if (!row) throw new Error("Ligne attendue avant le contrôle")
      await ctx.db.delete(row._id)
    })
    expect(await sample()).toEqual({ postsChecked: 1, rowsChecked: 1, mismatches: 1 })
    await t.run(async (ctx) => {
      const row = await ctx.db.query("postTags").withIndex("by_post", (q) => q.eq("postId", postId)).unique()
      if (!row) throw new Error("Ligne attendue dans l'échantillon")
      const { networkId, onRoot, tag, publishedAt } = row
      await ctx.db.insert("postTags", { postId, networkId, onRoot, tag, publishedAt })
    })
    expect(await sample()).toEqual({ postsChecked: 1, rowsChecked: 2, mismatches: 1 })
    await t.run(async (ctx) => { await ctx.db.delete(postId) })
    const orphaned = { postsChecked: 0, rowsChecked: 2, mismatches: 1 }
    expect(await sample()).toEqual(orphaned)
    expect(await sample()).toEqual(orphaned)
  })

  it("publier, modifier, retirer puis rétablir : les lignes suivent les mots-dièse de la publication", async () => {
    const { t, root, author } = await fixture()
    const { postId } = await author.as.mutation(POSTS.publish, { networkId: root, body: "Rentrée #Rare et #numérique" })
    const post = await t.run(async (ctx) => ctx.db.get(postId))
    expect(await rowsOf(t, postId)).toEqual([
      { networkId: root, onRoot: true, tag: "numérique", publishedAt: post?.publishedAt },
      { networkId: root, onRoot: true, tag: "rare", publishedAt: post?.publishedAt },
    ])
    await author.as.mutation(POSTS.edit, { networkId: root, postId, body: "Rentrée #autre seulement" })
    expect((await rowsOf(t, postId)).map((row) => row.tag)).toEqual(["autre"])
    await expectParity(t, postId)
    await author.as.mutation(POSTS.remove, { networkId: root, postId })
    expect(await rowsOf(t, postId)).toEqual([])
    await expectParity(t, postId)
    await t.run(async (ctx) => { await restoreTarget(ctx, { target: { kind: "post", id: postId }, networkId: root, ownerPersonId: author.personId }) })
    expect((await rowsOf(t, postId)).map((row) => row.tag)).toEqual(["autre"])
    await expectParity(t, postId)
  })

  it("la publication d'une page, puis sa modification par l'équipe : l'index suit le texte, une note aux abonnés n'y entre pas", async () => {
    const { t, root, author } = await fixture()
    await t.run(async (ctx) => {
      const row = await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", root).eq("personId", author.personId)).unique()
      if (row) await ctx.db.patch(row._id, { status: "verifiee" })
    })
    const { pageId } = await author.as.mutation(api.modules.pages.pages.createPage, { networkId: root, name: "Association des mots", ownerKind: "association" })
    const { postId } = await author.as.mutation(api.modules.pages.pages.publishAsPage, { networkId: root, pageId, body: "Assemblée #Bilan" })
    expect((await rowsOf(t, postId)).map((row) => row.tag)).toEqual(["bilan"])
    await author.as.mutation(api.modules.pages.pages.editPagePost, { networkId: root, pageId, postId, body: "Assemblée #compterendu", expectedBody: "Assemblée #Bilan", expectedEditedAt: null })
    expect((await rowsOf(t, postId)).map((row) => row.tag)).toEqual(["compterendu"])
    await expectParity(t, postId)
    const note = await author.as.mutation(api.modules.pages.pages.publishAsPage, { networkId: root, pageId, body: "Pour les abonnés #interne", audience: "followers" })
    expect(await rowsOf(t, note.postId)).toEqual([])
  })

  it("une audience réservée n'entre jamais dans l'index", async () => {
    const { t, root, author } = await fixture()
    const { postId } = await author.as.mutation(POSTS.publish, { networkId: root, body: "Entre nous #secret", audience: "connections" })
    expect(await rowsOf(t, postId)).toEqual([])
    await author.as.mutation(POSTS.edit, { networkId: root, postId, body: "Toujours entre nous #secret #prive" })
    expect(await rowsOf(t, postId)).toEqual([])
  })

  it("dans un réseau fermé : la ligne reste du réseau, et retirer la lecture depuis la racine la suit", async () => {
    const { t, root, closed, author } = await fixture()
    const kept = await author.as.mutation(POSTS.publish, { networkId: closed, body: "Entre nous #diaspora" })
    expect(await rowsOf(t, kept.postId)).toMatchObject([{ networkId: closed, onRoot: false, tag: "diaspora" }])
    const shown = await author.as.mutation(POSTS.publish, { networkId: closed, body: "Pour tous #diaspora", alsoOnRoot: true })
    expect(await rowsOf(t, shown.postId)).toMatchObject([{ networkId: closed, onRoot: true, tag: "diaspora" }])
    await author.as.mutation(POSTS.withdrawFromRoot, { networkId: root, postId: shown.postId })
    expect(await rowsOf(t, shown.postId)).toMatchObject([{ networkId: closed, onRoot: false, tag: "diaspora" }])
    await expectParity(t, shown.postId)
  })

  it("remplit une publication d'avant la table, rejoue sans effet et ne laisse aucune ligne orpheline", async () => {
    const { t, root, author } = await fixture()
    const now = Date.now()
    // Une publication d'avant l'index : aucune ligne, comme en ligne avant le remplissage.
    const postId = await t.run(async (ctx) => ctx.db.insert("posts", { networkId: root, authorPersonId: author.personId, body: "Ancienne #memoire #archives", tags: ["memoire", "archives"], audience: "public", visibility: "network", onRoot: true, status: "published", searchText: "ancienne", publishedAt: now, createdAt: now, updatedAt: now }))
    expect(await rowsOf(t, postId)).toEqual([])
    expect(await t.run(async (ctx) => syncPostTags(ctx, postId))).toEqual({ inserted: 2, deleted: 0 })
    await expectParity(t, postId)
    // Rejouée : rien n'est écrit.
    expect(await t.run(async (ctx) => syncPostTags(ctx, postId))).toEqual({ inserted: 0, deleted: 0 })
    // Des lignes qui ne disent plus la publication (mot disparu, date fausse, doublon) se retirent.
    await t.run(async (ctx) => {
      await ctx.db.insert("postTags", { networkId: root, onRoot: true, tag: "disparu", postId, publishedAt: now })
      await ctx.db.insert("postTags", { networkId: root, onRoot: true, tag: "memoire", postId, publishedAt: now - 1 })
      await ctx.db.insert("postTags", { networkId: root, onRoot: true, tag: "archives", postId, publishedAt: now })
    })
    expect(await t.run(async (ctx) => syncPostTags(ctx, postId))).toEqual({ inserted: 0, deleted: 3 })
    await expectParity(t, postId)
    // Une publication effacée n'en garde aucune.
    await t.run(async (ctx) => { await ctx.db.delete(postId) })
    expect(await t.run(async (ctx) => syncPostTags(ctx, postId))).toEqual({ inserted: 0, deleted: 2 })
    expect(await rowsOf(t, postId)).toEqual([])
  })
})
