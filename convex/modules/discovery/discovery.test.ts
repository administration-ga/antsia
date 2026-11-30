// @vitest-environment edge-runtime
/**
 * SD-12 — la page d'un mot-dièse et la suggestion lisent l'index des mots-dièse : un mot rare se
 * retrouve derrière des publications récentes ; une publication `network` d'un réseau fermé ne
 * sort ni vers la racine ni vers un autre réseau ; le blocage tait la page et la suggestion ; le
 * curseur survit à une page filtrée vide. SD-11 : la recherche paginée (`posts.searchPage`) lit
 * l'index plein texte page après page, sous `convex-test` comme en ligne.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { buildSearchableText } from "@antsia/social-domain/searchText"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { testConvex } from "../../test.setup"

type T = ReturnType<typeof testConvex>
type Member = { as: ReturnType<T["withIdentity"]>; personId: Id<"persons"> }
const DISCOVERY = api.modules.discovery.discovery
const POSTS = api.modules.posts.posts
const PAGE = { cursor: null, numItems: 10 }

beforeEach(() => vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210"))
afterEach(() => vi.unstubAllEnvs())

async function member(t: T, root: Id<"networks">, handle: string, closed?: Id<"networks">): Promise<Member> {
  const as = t.withIdentity({ subject: `sd12-discovery-${handle}` })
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
  return {
    t,
    root,
    closed: testClosed,
    author: await member(t, root, "auteur.mots", testClosed),
    neighbour: await member(t, root, "voisin.mots", testClosed),
    reader: await member(t, root, "lecteur.mots"),
  }
}

/** Des publications publiques récentes, sans le mot cherché, écrites d'un coup après `after`. */
async function recentPosts(t: T, networkId: Id<"networks">, author: Member, count: number, after: number) {
  await t.run(async (ctx) => {
    for (let index = 0; index < count; index++) {
      const at = after + 1_000 + index
      await ctx.db.insert("posts", { networkId, authorPersonId: author.personId, body: `Actualité ${index} #courant`, tags: ["courant"], audience: "public", visibility: "network", onRoot: true, status: "published", searchText: "actualite courant", publishedAt: at, createdAt: at, updatedAt: at })
    }
  })
}

const ids = (page: { page: readonly { _id: string }[] }) => page.page.map((item) => item._id)

describe("SD-12 — la page d'un mot-dièse et la suggestion", () => {
  it("rend un mot rare en tête, derrière quarante publications plus récentes", async () => {
    const { t, root, author, reader } = await fixture()
    const rare = await author.as.mutation(POSTS.publish, { networkId: root, body: "Une seule fois #Rarissime" })
    const publishedAt = (await t.run(async (ctx) => ctx.db.get(rare.postId)))?.publishedAt ?? 0
    await recentPosts(t, root, author, 40, publishedAt)
    // La fenêtre du National ne la voit plus : trente lignes, toutes plus récentes.
    const national = await reader.as.query(DISCOVERY.rootFeed, { networkId: root, paginationOpts: { cursor: null, numItems: 30 } })
    expect(ids(national)).not.toContain(rare.postId)
    // L'index la rend en tête, sous les deux formes de lecture et pour le mot saisi avec son signe.
    expect(ids(await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "#RARISSIME", paginationOpts: PAGE }))).toEqual([rare.postId])
    expect(ids(await reader.as.query(DISCOVERY.rootFeed, { networkId: root, tag: "rarissime", paginationOpts: PAGE }))).toEqual([rare.postId])
    const first = await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "rarissime", paginationOpts: PAGE })
    expect(first.page[0]).toMatchObject({ _id: rare.postId, tags: ["rarissime"] })
    // Un mot qui n'en est pas un : une page vide et close, sans lecture.
    expect(await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "deux mots", paginationOpts: PAGE })).toEqual({ page: [], isDone: true, continueCursor: "" })
  })

  it("une publication `network` d'un réseau fermé ne sort ni vers la racine ni vers un autre réseau", async () => {
    const { t, root, closed, author, neighbour, reader } = await fixture()
    const { postId } = await author.as.mutation(POSTS.publish, { networkId: closed, body: "Réservé à la diaspora #entrenous" })
    // Dans son réseau : la page et la suggestion la disent.
    expect(ids(await neighbour.as.query(DISCOVERY.tagFeed, { networkId: closed, tag: "entrenous", paginationOpts: PAGE }))).toEqual([postId])
    expect(await neighbour.as.query(DISCOVERY.tagSuggest, { networkId: closed, prefix: "entre" })).toEqual([{ tag: "entrenous" }])
    // Depuis la racine : rien, ni page ni suggestion.
    expect(ids(await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "entrenous", paginationOpts: PAGE }))).toEqual([])
    expect(ids(await reader.as.query(DISCOVERY.rootFeed, { networkId: root, tag: "entrenous", paginationOpts: PAGE }))).toEqual([])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "entre" })).toEqual([])
    // Depuis un autre réseau fermé : rien non plus.
    const other = await t.run(async (ctx) => {
      const now = Date.now()
      const networkId = await ctx.db.insert("networks", { slug: "autre-ferme", name: "Autre réseau", kind: "closed", parentId: root, status: "active", membershipPolicy: "open", defaultVisibility: "network", reachValues: [], theme: "antsia", createdAt: now, updatedAt: now })
      await ctx.db.insert("networkMemberships", { networkId, personId: reader.personId, status: "verifiee", role: "member", joinedAt: now, statusChangedAt: now })
      return networkId
    })
    expect(ids(await reader.as.query(DISCOVERY.tagFeed, { networkId: other, tag: "entrenous", paginationOpts: PAGE }))).toEqual([])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: other, prefix: "entre" })).toEqual([])
  })

  it("un auteur qui bloque le lecteur : page vide et suggestion absente", async () => {
    const { root, author, reader } = await fixture()
    const { postId } = await author.as.mutation(POSTS.publish, { networkId: root, body: "Mon quartier #pointdevue" })
    expect(ids(await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "pointdevue", paginationOpts: PAGE }))).toEqual([postId])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "point" })).toEqual([{ tag: "pointdevue" }])
    await author.as.mutation(api.modules.graph.connections.blockPerson, { networkId: root, targetPersonId: reader.personId })
    expect(ids(await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "pointdevue", paginationOpts: PAGE }))).toEqual([])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "point" })).toEqual([])
  })

  it("garde le curseur après une page filtrée vide", async () => {
    const { t, root, author, reader } = await fixture()
    const older = await author.as.mutation(POSTS.publish, { networkId: root, body: "Avant #suite" })
    const newer = await author.as.mutation(POSTS.publish, { networkId: root, body: "Après #suite" })
    // Le lecteur a masqué la plus récente : la première page (une ligne) est vide, sans être la dernière.
    await t.run(async (ctx) => { await ctx.db.insert("postMarks", { networkId: root, personId: reader.personId, postId: newer.postId, kind: "hidden", createdAt: Date.now() }) })
    const first = await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "suite", paginationOpts: { cursor: null, numItems: 1 } })
    expect(first.page).toEqual([])
    expect(first.isDone).toBe(false)
    const next = await reader.as.query(DISCOVERY.tagFeed, { networkId: root, tag: "suite", paginationOpts: { cursor: first.continueCursor, numItems: 1 } })
    expect(ids(next)).toEqual([older.postId])
  })

  it("suggère par sauts d'index, dans l'ordre, accents distincts, huit au plus", async () => {
    const { root, author, reader } = await fixture()
    await author.as.mutation(POSTS.publish, { networkId: root, body: "#numerique #numérique #nutrition #autre" })
    await author.as.mutation(POSTS.publish, { networkId: root, body: "Encore #numerique" })
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "#Nu" })).toEqual([{ tag: "numerique" }, { tag: "numérique" }, { tag: "nutrition" }])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "numé" })).toEqual([{ tag: "numérique" }])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "nu", limit: 2 })).toEqual([{ tag: "numerique" }, { tag: "numérique" }])
    // Trop court ou hors de la forme d'un mot : aucune suggestion, aucune lecture.
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "n" })).toEqual([])
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "nu mé" })).toEqual([])
    const many = Array.from({ length: 10 }, (_, index) => `#mot${String.fromCharCode(97 + index)}`).join(" ")
    await author.as.mutation(POSTS.publish, { networkId: root, body: many })
    expect(await reader.as.query(DISCOVERY.tagSuggest, { networkId: root, prefix: "mot" })).toHaveLength(8)
  })
})

describe("SD-11 — la recherche paginée", () => {
  it("lit l'index plein texte page après page, sans retri, et ne rend que ce que le lecteur peut lire", async () => {
    const { t, root, author, reader } = await fixture()
    // Écrites d'un coup (le débit de publication borne les gestes, pas la lecture éprouvée ici).
    const write = (body: string, audience: "public" | "connections", at: number) =>
      t.run(async (ctx) => ctx.db.insert("posts", { networkId: root, authorPersonId: author.personId, body, audience, visibility: "network", onRoot: true, status: "published", searchText: buildSearchableText(body), publishedAt: at, createdAt: at, updatedAt: at }))
    const now = Date.now()
    const published: Id<"posts">[] = []
    for (const [index, body] of ["Valise prête", "Ma valise bleue", "Une valise perdue"].entries()) published.push(await write(body, "public", now + index))
    await write("Valise entre nous", "connections", now + 10)
    // Pages de deux lignes de l'index au plus : la réservée est lue puis écartée, le curseur continue.
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    for (; pages < 5; pages++) {
      const page: { page: readonly { _id: string }[]; isDone: boolean; continueCursor: string } = await reader.as.query(POSTS.searchPage, { networkId: root, query: pages === 0 ? "  VALISE " : "valise", paginationOpts: { cursor, numItems: 2 } })
      expect(page.page.length).toBeLessThanOrEqual(2)
      seen.push(...ids(page))
      if (page.isDone) break
      cursor = page.continueCursor
    }
    expect(pages).toBeGreaterThan(0)
    expect(seen.sort()).toEqual([...published].sort())
    // Trop courte : page vide et close.
    expect(await reader.as.query(POSTS.searchPage, { networkId: root, query: "v", paginationOpts: PAGE })).toEqual({ page: [], isDone: true, continueCursor: "" })
    // La recherche historique (`search`) est inchangée : le même ensemble, du plus récent au plus ancien.
    expect((await reader.as.query(POSTS.search, { networkId: root, query: "valise" })).items.map((item) => item._id)).toEqual([...published].reverse())
  })
})
