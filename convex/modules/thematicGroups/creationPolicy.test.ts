// @vitest-environment edge-runtime
/**
 * DS-09 (antsia#177) — le statut minimal de création d'un groupe thématique, réglé par réseau :
 * DIASPORA.GA exige « vérifiée » au pilote (décision 3 de son plan 07), ANTSIA garde « déclarée ».
 * Le serveur garde sa garde, et `creationPolicy` dit la règle au lecteur.
 */
import { engineErrorCode } from "@antsia/social-contracts/errors"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import { SEED_CONFIRMATION } from "../../seeds/foundations"
import { joinDeclaredDiasporaFixture, openNetworkFeatures, testConvex } from "../../test.setup"

type T = ReturnType<typeof testConvex>
const NOW = Date.UTC(2026, 10, 30, 10)
const G = api.modules.thematicGroups.thematicGroups

beforeEach(() => {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function codeOf(promise: Promise<unknown>) {
  try { await promise } catch (error) { return engineErrorCode(error) }
  return null
}

async function person(t: T, handle: string, displayName: string) {
  const as = t.withIdentity({ subject: `auth-${handle}` })
  const personId = await as.mutation(api.modules.people.persons.ensureMyPerson, {})
  await as.mutation(api.modules.people.consents.recordConsent, { purpose: "social_profile", origin: "onboarding" })
  await as.mutation(api.modules.people.profile.publishMyProfile, { handle, displayName })
  return { as, personId }
}

async function setStatus(t: T, networkId: Id<"networks">, personId: Id<"persons">, status: "declaree" | "verifiee") {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("networkMemberships").withIndex("by_network_and_person", (q) => q.eq("networkId", networkId).eq("personId", personId)).unique()
    if (!row) throw new Error("Adhésion de fixture absente")
    await ctx.db.patch(row._id, { status })
  })
}

const createArgs = (networkId: Id<"networks">, idempotencyKey: string) => ({ networkId, name: "Entraide des étudiants", description: "Groupe de test", idempotencyKey })

describe("statut minimal de création d'un groupe, par réseau (DS-09)", { timeout: 120_000 }, () => {
  it("DIASPORA.GA : refusée à un membre déclaré, admise à un membre vérifié ; la règle est dite au lecteur", async () => {
    const t = testConvex()
    await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
    const { network: networkId } = await t.mutation(internal.modules.diaspora.seed.run, { confirmNonProduction: SEED_CONFIRMATION })
    await openNetworkFeatures(t, networkId)
    const awa = await person(t, "awa", "Awa MOUSSAVOU")
    await t.run(async (ctx) => {
      await ctx.db.insert("identityLinks", { personId: awa.personId, provider: "idn", subject: "idn-awa", loa: 2, nationality: "GA", linkedAt: NOW })
    })
    await joinDeclaredDiasporaFixture(awa.as, { networkId, facet: { countryOfResidence: "FR", city: "Paris" } })
    await setStatus(t, networkId, awa.personId, "declaree")

    expect(await awa.as.query(G.creationPolicy, { networkId })).toEqual({ canCreate: false, minStatus: "verifiee" })
    expect(await codeOf(awa.as.mutation(G.create, createArgs(networkId, "ds09-declaree-0001")))).toBe("statusInsufficient")
    const groups = await t.run(async (ctx) => (await ctx.db.query("thematicGroups").take(10)).length)
    expect(groups).toBe(0)

    await setStatus(t, networkId, awa.personId, "verifiee")
    expect(await awa.as.query(G.creationPolicy, { networkId })).toEqual({ canCreate: true, minStatus: "verifiee" })
    const created = await awa.as.mutation(G.create, createArgs(networkId, "ds09-verifiee-0001"))
    expect(created.created).toBe(true)
  })

  it("ANTSIA inchangé : un membre déclaré de la racine crée un groupe", async () => {
    const t = testConvex()
    const { root } = await t.mutation(internal.seeds.foundations.run, { confirmNonProduction: SEED_CONFIRMATION })
    const paul = await person(t, "paul", "Paul NDONG")
    await paul.as.mutation(api.modules.people.memberships.joinNetwork, { networkId: root })
    await setStatus(t, root, paul.personId, "declaree")
    expect(await paul.as.query(G.creationPolicy, { networkId: root })).toEqual({ canCreate: true, minStatus: "declaree" })
    const created = await paul.as.mutation(G.create, createArgs(root, "ds09-racine-0001"))
    expect(created.created).toBe(true)
  })
})
