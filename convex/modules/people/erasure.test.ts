// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, components, internal } from "../../_generated/api"
import type { Id } from "../../_generated/dataModel"
import type { ValidatorJSON } from "convex/values"
import { testConvex } from "../../test.setup"
import { diasporaTables } from "../diaspora/tables"
import { accessGaps, collectionPersonPaths, COLLECTION_REFERENCE_EXCEPTIONS, COLLECTION_REFERENCES_BY_PARENT, ERASURE_EXCLUDED_TABLES, indexPlan, ownerFields, RESIDUAL_SCAN_TABLES, scalarPersonPaths, SHORT_LIVED_TABLES } from "./dataAccess"
import { dataTableNames, directlyOwned, exportableRecord, exportKeyFields, referencesIn, shapeFor, unclassifiedDataTables } from "./dataInventory"
import { DATA_TABLE_POLICIES } from "./dataPolicies"
import { ERASURE_GRACE_MS } from "./erasure"

/** Ligne d'essai tirée du validateur : options présentes ou non, n-ième membre de chaque union. */
function sampleValue(shape: ValidatorJSON, variant: { optional: boolean; member: number }): unknown {
  switch (shape.type) {
    case "id": return `fixture-${shape.tableName}`
    case "string": return "fixture"
    case "number": return 1
    case "bigint": return 1n
    case "boolean": return true
    case "null": return null
    case "literal": return shape.value
    case "array": return []
    case "record": return {}
    case "union": return sampleValue(shape.value[variant.member % shape.value.length]!, variant)
    case "object": return Object.fromEntries(Object.entries(shape.value).flatMap(([key, field]) => field.optional && !variant.optional ? [] : [[key, sampleValue(field.fieldType, variant)]]))
    default: return null
  }
}

function setAt(row: Record<string, unknown>, path: string, value: string): void {
  const keys = path.split("."), last = keys.pop()!
  let target: unknown = row
  for (const key of keys) {
    target = target && typeof target === "object" ? (target as Record<string, unknown>)[key] : undefined
    if (!target || typeof target !== "object" || Array.isArray(target)) return
  }
  (target as Record<string, unknown>)[last] = value
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
async function fixture() {
  const t = testConvex(), now = Date.now()
  const user: unknown = await t.mutation(components.betterAuth.adapter.create, { input: { model: "user", data: { name: "Recette", email: "erasure-recette@example.test", emailVerified: true, createdAt: now, updatedAt: now } } })
  if (!user || typeof user !== "object" || !("_id" in user) || typeof user._id !== "string") throw new Error("Missing test user")
  const authUserId = user._id
  const as = t.withIdentity({ subject: authUserId })
  const personId = await t.run((ctx) => ctx.db.insert("persons", { authUserId, handle: "erasure.recette", displayName: "Recette", createdAt: now, updatedAt: now, publishedAt: now }))
  const other = await t.run((ctx) => ctx.db.insert("persons", { authUserId: "other-fixture", handle: "other.recette", displayName: "Other", createdAt: now, updatedAt: now, publishedAt: now }))
  const networkId = await t.run((ctx) => ctx.db.insert("networks", { slug: "erase-root", name: "Root", kind: "root", status: "active", membershipPolicy: "open", defaultVisibility: "network", reachValues: [], theme: "antsia", createdAt: now, updatedAt: now }))
  await t.run(async (ctx) => {
    for (const id of [personId, other]) await ctx.db.insert("networkMemberships", { networkId, personId: id, status: "verifiee", role: "member", joinedAt: now, statusChangedAt: now })
  })
  return { t, as, personId, other, networkId, now }
}

describe("PA5 — inventaire des données", () => {
  it("classe toutes les tables du schéma réel, y compris les tranches et preuves PA4", () => {
    expect(unclassifiedDataTables()).toEqual([])
    expect(dataTableNames()).toContain("idnProofs")
    expect(dataTableNames()).toContain("consularAttestations")
  })
  it("ADR-0044 : le pré-remplissage IDN de l'accueil est classé, hors du parcours générique, jamais « possédé » par une référence", () => {
    expect(DATA_TABLE_POLICIES).toHaveProperty("idnPrefills")
    expect(ERASURE_EXCLUDED_TABLES.has("idnPrefills")).toBe(true)
    expect(directlyOwned("idnPrefills", { _id: "row", _creationTime: 1, authUserId: "person" }, "person")).toBe(false)
  })
  it("dérive les références obligatoires, facultatives et imbriquées", () => {
    const row = { authorPersonId: "person", media: [{ storageId: "blob" }], mentionedPersonIds: ["other"] }
    expect(referencesIn(row, shapeFor("posts"))).toEqual(expect.arrayContaining([{ table: "persons", id: "person" }, { table: "persons", id: "other" }, { table: "_storage", id: "blob" }]))
  })
  it("une mention seule ne rend pas la publication d'autrui propriété de la personne", () => {
    expect(directlyOwned("posts", { _id: "post", _creationTime: 1, authorPersonId: "other", mentionedPersonIds: ["person"] }, "person")).toBe(false)
  })
  it("l'export ne donne aucun contenu par une mention, un geste administratif ou un aperçu partagé", () => {
    const metadata = { _id: "row", _creationTime: 1 }
    expect(exportableRecord("posts", { ...metadata, authorPersonId: "other", mentionedPersonIds: ["person"], body: "Private other" }, "person")).toBeNull()
    expect(exportableRecord("pageSignatories", { ...metadata, personId: "other", grantedByPersonId: "person" }, "person")).toBeNull()
    expect(exportableRecord("personalThreads", { ...metadata, personLow: "person", personHigh: "other", lastMessageText: "Private other" }, "person")).not.toHaveProperty("lastMessageText")
    expect(exportableRecord("reports", { ...metadata, ownerPersonId: "person", reporterPersonId: "other", note: "Private reporter", decisionReason: "Motif" }, "person")).toEqual(expect.objectContaining({ decisionReason: "Motif" }))
    expect(exportableRecord("reports", { ...metadata, ownerPersonId: "person", reporterPersonId: "other", note: "Private reporter" }, "person")).not.toHaveProperty("note")
    expect(exportableRecord("pushSubscriptions", { ...metadata, personId: "person", credential: { endpoint: "secret", keys: { auth: "secret" } }, token: "secret" }, "person")).not.toHaveProperty("credential")
    const copy = exportableRecord("personalMessages", { ...metadata, senderPersonId: "person", content: "Private other original", attachmentFiles: [{ storageId: "other-blob" }], forwardedFrom: { messageId: "other-original" } }, "person")
    expect(copy).not.toHaveProperty("content")
    expect(copy).not.toHaveProperty("attachmentFiles")
    expect(copy).not.toHaveProperty("forwardedFrom")
    const incoming = { ...metadata, personIdLow: "person", personIdHigh: "other", status: "blocked", blockedByPersonId: "other" }
    expect(exportableRecord("connections", incoming, "person")).toBeNull()
    expect(exportableRecord("connections", { ...incoming, blockedByPersonId: "person" }, "person")).not.toBeNull()
    const intention = { ...metadata, blockerPersonId: "other", targetPersonId: "person" }
    expect(exportableRecord("personBlocks", intention, "person")).toBeNull()
    expect(exportableRecord("personBlocks", { ...intention, blockerPersonId: "person", targetPersonId: "other" }, "person")).not.toBeNull()
    expect(directlyOwned("personBlocks", intention, "person")).toBe(true)
  })
  it("DP-F1 : chaque chemin de personne, de parent, de chaîne et de copie a un index, ou une exception nommée", () => {
    expect(accessGaps()).toEqual([])
    // Repli de propriété : les champs propriétaires sont de vraies références de personne.
    for (const table of dataTableNames()) for (const field of ownerFields(table)) expect(scalarPersonPaths(table), `${table}.${field}`).toContain(field)
  })
  it("DP-F1 : les exceptions restent justes — tranche diaspora seulement, jamais une entrée devenue inutile", () => {
    for (const [table, reason] of Object.entries(RESIDUAL_SCAN_TABLES)) {
      expect(Object.keys(diasporaTables), table).toContain(table)
      expect(reason.length).toBeGreaterThan(10)
      const uncovered = [...scalarPersonPaths(table), ...(DATA_TABLE_POLICIES[table]?.parents ?? [])].filter((path) => !indexPlan(table, path))
      expect(uncovered, `${table} : index ajouté, retirer l'exception`).not.toEqual([])
    }
    // Tables purgées en secondes : une échéance indexée (lue par la purge planifiée), aucun parent, aucun tableau.
    for (const table of Object.keys(SHORT_LIVED_TABLES)) {
      expect(indexPlan(table, "expiresAt"), `${table} : purge par échéance`).not.toBeNull()
      expect(DATA_TABLE_POLICIES[table]?.parents ?? [], table).toEqual([])
      expect(collectionPersonPaths(table), table).toEqual([])
    }
    const collections = dataTableNames().flatMap((table) => collectionPersonPaths(table).map((path) => `${table}.${path}`)).sort()
    expect([...Object.keys(COLLECTION_REFERENCES_BY_PARENT), ...Object.keys(COLLECTION_REFERENCE_EXCEPTIONS)].sort()).toEqual(collections)
  })
  it("DP-F1 : seuls les champs lus par l'export ouvrent une ligne (aucune autre référence de personne)", () => {
    for (const table of dataTableNames()) {
      if (table === "persons") continue
      const keys = exportKeyFields(table), paths = scalarPersonPaths(table)
      for (const key of keys) expect(paths, `${table}.${key}`).toContain(key)
      for (const optional of [false, true]) for (let member = 0; member < 40; member++) {
        const row = { ...(sampleValue(shapeFor(table), { optional, member }) as Record<string, unknown>), _id: "row", _creationTime: 1 }
        for (const path of paths) setAt(row, path, keys.includes(path) ? "other" : "person")
        expect(exportableRecord(table, row, "person"), `${table} (${optional ? "options" : "sans options"}, membre ${member})`).toBeNull()
      }
    }
  })
  it("PA10 : le curseur de fil s'exporte sans progression technique ni référence étrangère ; entrées et diffusions jamais", () => {
    const row = { _id: "cursor", _creationTime: 1, networkId: "network", personId: "person", scope: "pour_vous", accessVersion: "privee", generation: 1, status: "building", phase: "follows", step: 3, sourceDone: false, sourceCursor: "progression-privee", postCursor: "progression-privee", activePersonId: "other", windowStart: 1, cutoff: 2, startedAt: 1, updatedAt: 1 }
    const projected = exportableRecord("feedCursors", row, "person")
    expect(projected).toMatchObject({ _id: "cursor", networkId: "network", personId: "person", scope: "pour_vous", status: "building", windowStart: 1, startedAt: 1 })
    for (const field of ["activePersonId", "sourceCursor", "postCursor", "phase", "generation", "cutoff"]) expect(projected).not.toHaveProperty(field)
    expect(exportableRecord("feedCursors", row, "other")).toBeNull()
    expect(exportableRecord("feedEntries", { _id: "entry", _creationTime: 1, personId: "person", postId: "post" }, "person")).toBeNull()
    expect(exportableRecord("feedFanoutJobs", { _id: "fanout", _creationTime: 1, postId: "post" }, "person")).toBeNull()
    // SD-12 : la ligne d'index d'un mot-dièse n'est jamais une donnée exportée ; la publication l'est.
    expect(exportableRecord("postTags", { _id: "tag", _creationTime: 1, networkId: "network", onRoot: true, tag: "recette", postId: "post", publishedAt: 1 }, "person")).toBeNull()
  })
  it("IC-02 : un message vocal s'exporte à ses deux parties, sans blob ; l'état d'écoute au destinataire seul", () => {
    const voicemail = { _id: "vm", _creationTime: 1, networkId: "network", recipientPersonId: "person", fromPersonId: "other", callId: "call", audioStorageId: "blob", durationMs: 15_000, isRead: true, readAt: 2, createdAt: 1 }
    expect(exportableRecord("voicemails", voicemail, "person")).toEqual({ _id: "vm", _creationTime: 1, networkId: "network", recipientPersonId: "person", fromPersonId: "other", callId: "call", durationMs: 15_000, isRead: true, readAt: 2, createdAt: 1 })
    const sent = exportableRecord("voicemails", voicemail, "other")
    expect(sent).toEqual(expect.objectContaining({ _id: "vm", fromPersonId: "other", durationMs: 15_000 }))
    for (const field of ["isRead", "readAt", "audioStorageId"]) expect(sent).not.toHaveProperty(field)
    expect(exportableRecord("voicemails", voicemail, "third")).toBeNull()
    expect(directlyOwned("voicemails", voicemail, "person")).toBe(true)
    expect(directlyOwned("voicemails", voicemail, "other")).toBe(true)
  })

})

describe("PA5 — droits personnels", () => {
  it("demande confirmée, répétition idempotente, annulation pendant le délai", async () => {
    const { t, as, personId } = await fixture()
    const first = await as.mutation(api.modules.people.erasure.requestErasure, { confirmation: "DELETE_MY_ANTSIA_ACCOUNT" })
    expect(first.dueAt).toBe(Date.now() + ERASURE_GRACE_MS)
    expect(await as.mutation(api.modules.people.erasure.requestErasure, { confirmation: "DELETE_MY_ANTSIA_ACCOUNT" })).toEqual(first)
    await as.mutation(api.modules.people.erasure.cancelErasure, {})
    expect(await as.query(api.modules.people.erasure.myErasure, {})).toBeNull()
    expect((await t.run((ctx) => ctx.db.get(personId)))?.deletionRequestedAt).toBeUndefined()
  })
  it("aucune purge avant l'échéance et aucune annulation après", async () => {
    const { t, as, personId } = await fixture()
    await as.mutation(api.modules.people.erasure.requestErasure, { confirmation: "DELETE_MY_ANTSIA_ACCOUNT" })
    const job = await t.run((ctx) => ctx.db.query("dataErasureJobs").first())
    await t.mutation(internal.modules.people.erasure.continueErasure, { jobId: job!._id })
    expect(await t.run((ctx) => ctx.db.get(personId))).not.toBeNull()
    vi.setSystemTime(Date.now() + ERASURE_GRACE_MS)
    await expect(as.mutation(api.modules.people.erasure.cancelErasure, {})).rejects.toThrow()
  })
  it("export paginé ne rend ni contacts/jetons ni données d'autrui ; session relue", async () => {
    const { t, as, personId, other } = await fixture()
    const result = await as.mutation(api.modules.people.erasure.exportMyData, {})
    const index = dataTableNames().indexOf("persons")
    const page = await as.query(api.modules.people.erasure.exportMyDataPage, { exportId: result.exportId, tableIndex: index, cursor: null })
    expect(JSON.parse(page.json)).toEqual([expect.objectContaining({ _id: personId })])
    expect(page.json).not.toContain("authUserId")
    await expect(t.withIdentity({ subject: "other-fixture" }).query(api.modules.people.erasure.exportMyDataPage, { exportId: result.exportId, tableIndex: index, cursor: null })).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.get(other))).not.toBeNull()
  })
  it("ADR-0044 : l'export rend le pré-remplissage IDN de la personne, sans clé de compte ni ligne d'autrui", async () => {
    const { t, as, personId, now } = await fixture()
    const authUserId = (await t.run((ctx) => ctx.db.get(personId)))!.authUserId
    await t.run(async (ctx) => {
      await ctx.db.insert("idnPrefills", { authUserId, givenNames: "Recette", familyName: "NDONG", idnIdentifier: "ndong.recette", observedAt: now, expiresAt: now + 60_000 })
      await ctx.db.insert("idnPrefills", { authUserId: "other-fixture", givenNames: "Autrui", observedAt: now, expiresAt: now + 60_000 })
    })
    // Horloge figée : l'export ne rend que des lignes nées avant sa demande.
    vi.setSystemTime(now + 1_000)
    const result = await as.mutation(api.modules.people.erasure.exportMyData, {})
    const page = await as.query(api.modules.people.erasure.exportMyDataPage, { exportId: result.exportId, tableIndex: dataTableNames().indexOf("idnPrefills"), cursor: null })
    expect(JSON.parse(page.json)).toEqual([expect.objectContaining({ givenNames: "Recette", familyName: "NDONG", idnIdentifier: "ndong.recette", expiresAt: now + 60_000 })])
    expect(page.json).not.toContain("authUserId")
    expect(page.json).not.toContain("Autrui")
    expect(page.cursor).toBeNull()
  })
  it("R9 purge contenus, blobs, copies, preuves, relations et sessions, avec références anonymes préservées", async () => {
    const { t, as, personId, other, networkId, now } = await fixture()
    await as.query(api.modules.people.persons.getMyPerson, {})
    const session = await t.query(components.betterAuth.adapter.findMany, { model: "session", where: [{ field: "userId", value: (await t.run((ctx) => ctx.db.get(personId)))!.authUserId }], paginationOpts: { cursor: null, numItems: 20 } })
    // Plus d’une page : un curseur oublié ne pourrait jamais atteindre la trace personnelle finale.
    for (let n = 0; n < 25; n++) await t.mutation(components.betterAuth.adapter.create, { input: { model: "verification", data: { identifier: `other-${n}`, value: "unrelated", expiresAt: now + 1000, createdAt: now, updatedAt: now } } })
    for (const data of [{ identifier: "sign-in-otp-erasure-recette@example.test", value: "fictional-otp" }, { identifier: "one-time-token:fictional", value: session.page[0]!.token }]) await t.mutation(components.betterAuth.adapter.create, { input: { model: "verification", data: { ...data, expiresAt: now + 1000, createdAt: now, updatedAt: now } } })
    const blob = await t.run((ctx) => ctx.storage.store(new Blob(["fictional"])))
    const voicemailBlob = await t.run((ctx) => ctx.storage.store(new Blob(["fictional voicemail"])))
    let original!: Id<"personalMessages">, copied!: Id<"personalMessages">, post!: Id<"posts">, threadId!: Id<"personalThreads">, voicemail!: Id<"voicemails">
    let liveSession!: Id<"liveSessions">, recordingConsent!: Id<"liveRecordingConsents">, postTag!: Id<"postTags">
    await t.run(async (ctx) => {
      // DL-02 : l'accord de la personne à l'enregistrement du direct d'autrui part avec elle ; le direct reste.
      liveSession = await ctx.db.insert("liveSessions", { networkId, hostPersonId: other, title: "Direct d'autrui", roomName: "direct-erasure", status: "ended", audience: "public", chatMode: "open", stageFormat: "computer", stageLayout: "adaptive", maxViewers: 200, replayRequested: true, createdAt: now, updatedAt: now })
      recordingConsent = await ctx.db.insert("liveRecordingConsents", { networkId, sessionId: liveSession, personId, acceptedAt: now })
      post = await ctx.db.insert("posts", { networkId, authorPersonId: personId, body: "Private original", audience: "public", visibility: "network", status: "published", searchText: "private original", publishedAt: now, createdAt: now, updatedAt: now })
      await ctx.db.insert("postComments", { networkId, postId: post, authorPersonId: other, body: "Other reply", status: "published", createdAt: now, updatedAt: now })
      // SD-12 : l'index des mots-dièse part avec sa publication.
      postTag = await ctx.db.insert("postTags", { networkId, onRoot: false, tag: "original", postId: post, publishedAt: now })
      await ctx.db.insert("fileScans", { storageId: blob, networkId, uploadedByPersonId: personId, source: "profile", status: "clean", attempts: 1, createdAt: now, updatedAt: now })
      await ctx.db.patch(personId, { avatarStorageId: blob })
      await ctx.db.insert("identityLinks", { personId, provider: "idn", subject: "fictional-idn-sub", loa: 2, linkedAt: now })
      await ctx.db.insert("idnProofs", { subject: "fictional-idn-sub", loa: 2, observedAt: now })
      // ADR-0044 : le pré-remplissage de l'accueil, rangé sous l'utilisateur Better Auth, part avec la personne.
      const authUserId = (await ctx.db.get(personId))!.authUserId
      await ctx.db.insert("idnPrefills", { authUserId, givenNames: "Recette", idnIdentifier: "erasure.recette", observedAt: now, expiresAt: now + ERASURE_GRACE_MS * 2 })
      await ctx.db.insert("idnPrefills", { authUserId: "other-fixture", givenNames: "Autrui", observedAt: now, expiresAt: now + ERASURE_GRACE_MS * 2 })
      const thread = await ctx.db.insert("personalThreads", { networkId, personLow: personId, personHigh: other, initiatedByPersonId: personId, status: "active", lastMessageAt: now, createdAt: now })
      threadId = thread
      original = await ctx.db.insert("personalMessages", { networkId, threadId: thread, senderPersonId: personId, content: "Copied private data", createdAt: now })
      copied = await ctx.db.insert("personalMessages", { networkId, threadId: thread, senderPersonId: other, content: "Copied private data", forwardedFrom: { kind: "personal", threadId: thread, messageId: original }, createdAt: now })
      await ctx.db.patch(thread, { lastMessageAt: now, lastMessageByPersonId: other, lastMessageText: "Copied private data", lastMessageKind: "text" })
      // IC-02 : un message vocal REÇU d'autrui part avec son destinataire, enregistrement compris.
      const callId = await ctx.db.insert("calls", { networkId, kind: "direct", status: "ended", callStatus: "missed", roomName: "erasure-room", createdByPersonId: other, calleePersonId: personId, mediaType: "audio", maxParticipants: 2, startedAt: now, endedAt: now })
      voicemail = await ctx.db.insert("voicemails", { networkId, recipientPersonId: personId, fromPersonId: other, callId, audioStorageId: voicemailBlob, durationMs: 15_000, isRead: false, createdAt: now })
    })
    await as.mutation(api.modules.people.erasure.requestErasure, { confirmation: "DELETE_MY_ANTSIA_ACCOUNT" })
    const job = await t.run((ctx) => ctx.db.query("dataErasureJobs").first())
    vi.setSystemTime(Date.now() + ERASURE_GRACE_MS + 1)
    await t.mutation(internal.modules.people.erasure.continueErasure, { jobId: job!._id })
    // Le harnais termine 100 continuations par défaut ; l’inventaire complet traverse plus de tables.
    for (let step = 0; step < 1500 && await t.run((ctx) => ctx.db.get(job!._id)); step++) {
      vi.runAllTimers()
      await t.finishInProgressScheduledFunctions()
    }
    expect(await t.run((ctx) => ctx.db.get(personId))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(post))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(postTag))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(original))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(recordingConsent))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(liveSession))).not.toBeNull()
    const copy = await t.run((ctx) => ctx.db.get(copied))
    expect((await t.run((ctx) => ctx.db.get(threadId)))?.lastMessageText).toBeUndefined()
    expect(copy?.content).toBeUndefined()
    expect(copy?.deletedAt).toBeDefined()
    expect(await t.run((ctx) => ctx.db.system.get("_storage", blob))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(voicemail))).toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get("_storage", voicemailBlob))).toBeNull()
    expect(await t.run((ctx) => ctx.db.query("idnProofs").first())).toBeNull()
    expect((await t.run((ctx) => ctx.db.query("idnPrefills").take(5))).map((row) => row.authUserId)).toEqual(["other-fixture"])
    expect((await t.query(components.betterAuth.adapter.findMany, { model: "verification", where: [{ field: "identifier", value: "sign-in-otp-erasure-recette@example.test" }], paginationOpts: { cursor: null, numItems: 20 } })).page).toEqual([])
    expect((await t.query(components.betterAuth.adapter.findMany, { model: "verification", where: [{ field: "identifier", value: "one-time-token:fictional" }], paginationOpts: { cursor: null, numItems: 20 } })).page).toEqual([])
    expect((await t.query(components.betterAuth.adapter.findMany, { model: "verification", paginationOpts: { cursor: null, numItems: 30 } })).page).toHaveLength(25)
    expect(await t.run((ctx) => ctx.db.query("dataErasureJobs").first())).toBeNull()
    expect(await t.run((ctx) => ctx.db.query("dataErasureTargets").first())).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(other))).not.toBeNull()
    await expect(as.query(api.modules.people.erasure.myErasure, {})).rejects.toThrow()
  }, 20_000)
})
