// @vitest-environment edge-runtime
/**
 * IM-09 (plan 04 de DIASPORA.GA, décision « Messages dans la coque » du 30/11/2026, lot 3) :
 * dans Messages, le correspondant porte ses BADGES de confiance.
 *
 *  · calculés à CHAQUE lecture, comme le mini-profil — jamais stockés : une révocation se lit au
 *    rendu suivant, sans qu'aucune ligne de la messagerie ne change ;
 *  · DTO en liste blanche : le nom, l'identifiant, l'accroche, la photo, la source, les badges —
 *    rien d'autre, ni facette ni pays (le pays est lu par l'application, sous la visibilité par
 *    champ de sa facette) ;
 *  · un blocage rend le même refus qu'un fil inventé ;
 *  · dans un réseau gouverné par la tranche `diaspora`, l'adhésion consulaire vérifiée porte le
 *    badge local, et un pays masqué par son titulaire ne se lit pas.
 * Données de fixture fictives.
 */
import { engineErrorCode } from "@antsia/social-contracts/errors"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { joinDeclaredDiasporaFixture, openNetworkFeatures, testConvex } from "../../test.setup"

type T = ReturnType<typeof testConvex>
type Person = { as: ReturnType<T["withIdentity"]>; personId: Id<"persons">; handle: string }

const M = api.modules.messaging
const NOW = Date.UTC(2026, 10, 30, 9)
/** Les champs d'une étiquette de correspondant servie par la boîte : la liste blanche d'IM-09. */
const COUNTERPART_KEYS = ["avatarUrl", "badges", "displayName", "handle", "headline", "personId", "source"]

beforeEach(() => {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function person(t: T, handle: string): Promise<Person> {
  const as = t.withIdentity({ subject: `im09-${handle}` })
  const personId = await as.mutation(api.modules.people.persons.ensureMyPerson, {})
  await as.mutation(api.modules.people.consents.recordConsent, { purpose: "social_profile", origin: "onboarding" })
  await as.mutation(api.modules.people.profile.publishMyProfile, { handle, displayName: handle })
  return { as, personId, handle }
}

async function connect(t: T, networkId: Id<"networks">, a: Person, b: Person): Promise<void> {
  await t.run(async (ctx) => {
    const [low, high] = a.personId < b.personId ? [a.personId, b.personId] : [b.personId, a.personId]
    await ctx.db.insert("connections", { networkId, personIdLow: low, personIdHigh: high, requestedByPersonId: a.personId, recipientPersonId: b.personId, status: "accepted", requestedAt: NOW, respondedAt: NOW, updatedAt: NOW })
  })
}

async function inbox(networkId: Id<"networks">, reader: Person) {
  return (await reader.as.query(M.inbox.paginateMyThreads, { networkId, cursor: null, limit: 20 })).items
}

async function caughtCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error) {
    return engineErrorCode(error)
  }
}

/** Le réseau racine, deux personnes publiées et reliées, un fil ouvert par Bob. */
async function rootPair() {
  const t = testConvex()
  const { root } = await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
  const enter = async (handle: string) => {
    const someone = await person(t, handle)
    await someone.as.mutation(api.modules.people.memberships.joinNetwork, { networkId: root })
    return someone
  }
  const alice = await enter("alice")
  const bob = await enter("bob")
  await connect(t, root, alice, bob)
  const { threadId } = await bob.as.mutation(M.inbox.startThreadWithHandle, { networkId: root, handle: "alice", initialMessage: "Bonjour" })
  return { t, root, alice, bob, threadId, enter }
}

describe("IM-09 — badges du correspondant, calculés à la lecture", () => {
  it("le badge Vérifié suit le lien d'identité vivant, relu à chaque lecture, jamais stocké", async () => {
    const { t, root, alice, bob, threadId } = await rootPair()
    expect((await inbox(root, alice))[0]!.counterpart.badges).toEqual(["community"])

    const linkId = await t.run(async (ctx) => ctx.db.insert("identityLinks", { personId: bob.personId, provider: "idn", subject: `idn-${bob.personId}`, loa: 2, nationality: "GA", linkedAt: NOW }))
    const [row] = await inbox(root, alice)
    expect(row!.counterpart).toMatchObject({ personId: bob.personId, source: "published", badges: ["verified"] })
    expect((await alice.as.query(M.inbox.getThread, { networkId: root, threadId }))!.counterpart.badges).toEqual(["verified"])
    const page = await alice.as.query(M.messages.paginateMessages, { networkId: root, threadId, paginationOpts: { numItems: 10, cursor: null } })
    expect(page.page[0]!.sender.badges).toEqual(["verified"])

    // La révocation se lit au rendu suivant : aucune écriture dans la messagerie entre les deux.
    await t.run(async (ctx) => ctx.db.patch(linkId, { revokedAt: NOW }))
    expect((await inbox(root, alice))[0]!.counterpart.badges).toEqual(["community"])

    // Aucune ligne ne garde un badge comme vérité : ni le fil, ni ses messages, ni la personne.
    const stored = await t.run(async (ctx) => ({
      threads: await ctx.db.query("personalThreads").take(10),
      messages: await ctx.db.query("personalMessages").take(10),
      persons: await ctx.db.query("persons").take(10),
    }))
    for (const doc of [...stored.threads, ...stored.messages, ...stored.persons]) {
      expect(Object.keys(doc).filter((key) => key.toLowerCase().includes("badge"))).toEqual([])
    }
  })

  it("sert une étiquette en LISTE BLANCHE, sans badge pour un profil retiré", async () => {
    const { t, root, alice, bob, threadId } = await rootPair()
    await t.run(async (ctx) => ctx.db.insert("identityLinks", { personId: bob.personId, provider: "idn", subject: `idn-${bob.personId}`, loa: 3, nationality: "GA", linkedAt: NOW }))
    const [row] = await inbox(root, alice)
    expect(Object.keys(row!.counterpart).sort()).toEqual(COUNTERPART_KEYS)
    expect(Object.keys((await alice.as.query(M.inbox.getThread, { networkId: root, threadId }))!.counterpart).sort()).toEqual(COUNTERPART_KEYS)

    // Un profil retiré garde son lien d'identité, mais rien n'est projeté hors du profil publié.
    await bob.as.mutation(api.modules.people.profile.withdrawMyProfile, {})
    expect((await inbox(root, alice))[0]!.counterpart).toMatchObject({ source: "account", handle: null, badges: [] })
  })

  it("un blocage rend le même refus qu'un fil inventé, des deux côtés", async () => {
    const { t, root, alice, bob, threadId, enter } = await rootPair()
    await t.run(async (ctx) => ctx.db.insert("identityLinks", { personId: bob.personId, provider: "idn", subject: `idn-${bob.personId}`, loa: 2, nationality: "GA", linkedAt: NOW }))
    // Un fil d'autrui : la référence du refus indistinct.
    const carla = await enter("carla")
    const dave = await enter("dave")
    await connect(t, root, carla, dave)
    const foreign = await carla.as.mutation(M.inbox.startThreadWithHandle, { networkId: root, handle: "dave", initialMessage: "Bonjour" })
    const foreignPage = alice.as.query(M.messages.paginateMessages, { networkId: root, threadId: foreign.threadId, paginationOpts: { numItems: 10, cursor: null } })
    const refusal = await caughtCode(foreignPage)
    expect(refusal).toBe("notFound")
    expect(await alice.as.query(M.inbox.getThread, { networkId: root, threadId: foreign.threadId })).toBeNull()

    await alice.as.mutation(api.modules.graph.connections.blockPerson, { networkId: root, targetPersonId: bob.personId })
    for (const reader of [alice, bob]) {
      expect(await inbox(root, reader)).toEqual([])
      expect(await reader.as.query(M.inbox.getThread, { networkId: root, threadId })).toBeNull()
      expect(await caughtCode(reader.as.query(M.messages.paginateMessages, { networkId: root, threadId, paginationOpts: { numItems: 10, cursor: null } }))).toBe(refusal)
    }
  })
})

describe("IM-09 — dans un réseau gouverné par la tranche diaspora", () => {
  /** Un membre DÉCLARÉ (IDN de garantie 1 : « Communauté »), entré avec sa facette. */
  async function member(t: T, networkId: Id<"networks">, handle: string, facet: { countryOfResidence: string; visibility?: { countryOfResidence?: "only_me" | "connections" | "country" | "network" } }) {
    const someone = await person(t, handle)
    await t.run(async (ctx) => {
      await ctx.db.insert("identityLinks", { personId: someone.personId, provider: "idn", subject: `idn-${someone.personId}`, loa: 1, nationality: "GA", linkedAt: NOW })
    })
    await joinDeclaredDiasporaFixture(someone.as, { networkId, facet })
    return someone
  }

  async function diasporaPair() {
    const t = testConvex()
    await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
    const { network } = await t.mutation(internal.modules.diaspora.seed.run, { confirmNonProduction: SEED_CONFIRMATION })
    await openNetworkFeatures(t, network)
    // Ada masque son pays (« moi seul ») ; Bea le laisse au réseau.
    const ada = await member(t, network, "ada.fixture", { countryOfResidence: "FR", visibility: { countryOfResidence: "only_me" } })
    const bea = await member(t, network, "bea.fixture", { countryOfResidence: "BE" })
    await connect(t, network, ada, bea)
    const { threadId } = await ada.as.mutation(M.inbox.startThreadWithHandle, { networkId: network, handle: "bea.fixture", initialMessage: "Bonjour" })
    return { t, network, ada, bea, threadId }
  }

  it("l'adhésion consulaire vérifiée porte le badge local, relu à chaque lecture", async () => {
    const { t, network, ada, bea } = await diasporaPair()
    expect((await inbox(network, bea))[0]!.counterpart.badges).toEqual(["community"])
    await t.run(async (ctx) => {
      const row = await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", network).eq("personId", ada.personId)).unique()
      if (row) await ctx.db.patch(row._id, { status: "verifiee", verifiedBy: "consulat" })
    })
    expect((await inbox(network, bea))[0]!.counterpart.badges).toEqual(["verified"])
  })

  it("un pays masqué par son titulaire ne se lit ni dans l'étiquette ni dans la facette lue par l'application", async () => {
    const { network, ada, bea } = await diasporaPair()
    const [row] = await inbox(network, bea)
    expect(Object.keys(row!.counterpart).sort()).toEqual(COUNTERPART_KEYS)
    expect(JSON.stringify(row!.counterpart)).not.toContain("FR")
    // La lecture de l'emplacement d'en-tête (DIASPORA.GA) : la facette projetée pour le lecteur.
    const hidden = await bea.as.query(api.modules.diaspora.profile.memberFacet, { networkId: network, handle: "ada.fixture" })
    expect(hidden?.facet.countryOfResidence).toBeUndefined()
    // Le sens inverse : un pays laissé au réseau se lit.
    const shown = await ada.as.query(api.modules.diaspora.profile.memberFacet, { networkId: network, handle: "bea.fixture" })
    expect(shown?.facet.countryOfResidence).toBe("BE")
  })
})
