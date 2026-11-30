/** PA5 — forme fermée des jobs et phrases de transport indépendantes des contenus sociaux. */
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { isTestFile, listFiles, parseSource, readRepoFile, walk } from "./lib/source-files"

const JOB_FIELDS = new Set(["networkId", "recipientPersonId", "channel", "notificationId", "callId", "subscriptionId", "applicationId", "category", "dedupKey", "weekStart", "state", "attempts", "nextAttemptAt", "leaseUntil", "leaseToken", "providerReceiptId", "resultCode", "createdAt", "updatedAt", "nativeBindingId", "sessionGeneration", "nativeExpiresAt"])
function illegalJobFields(text: string): string[] {
  const source = parseSource("tables.ts", text), illegal: string[] = []
  walk(source, (node) => {
    if (!ts.isPropertyAssignment(node) || !ts.isIdentifier(node.name) || node.name.text !== "notificationDeliveryJobs" || !ts.isCallExpression(node.initializer)) return
    // Remonte les .index() pour retrouver l'appel defineTable().
    let expression: ts.Expression = node.initializer
    while (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression)) expression = expression.expression.expression
    if (!ts.isCallExpression(expression) || !ts.isIdentifier(expression.expression) || expression.expression.text !== "defineTable") return
    const fields = expression.arguments[0]
    if (!fields || !ts.isObjectLiteralExpression(fields)) { illegal.push("opaqueFields"); return }
    for (const field of fields.properties) {
      if (!ts.isPropertyAssignment(field) || !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))) { illegal.push("opaqueField"); continue }
      if (!JOB_FIELDS.has(field.name.text)) illegal.push(field.name.text)
    }
  })
  return illegal
}

function unsafeTransportCopy(text: string): string[] {
  const source = parseSource("transports.ts", text), findings: string[] = []
  walk(source, (node) => {
    if (!ts.isPropertyAssignment(node) || !ts.isIdentifier(node.name)) return
    if (node.name.text === "title" && !(ts.isIdentifier(node.initializer) && node.initializer.text === "BRAND_NAME")) findings.push("title")
    if (node.name.text === "body") {
      const neutral = ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "neutralNotificationMessage"
      const serialized = ts.isCallExpression(node.initializer) && ts.isPropertyAccessExpression(node.initializer.expression) && ts.isIdentifier(node.initializer.expression.expression) && node.initializer.expression.expression.text === "JSON" && node.initializer.expression.name.text === "stringify"
      const oauthForm = ts.isNewExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "URLSearchParams"
      if (!neutral && !serialized && !oauthForm) findings.push("body")
    }
  })
  return findings
}

/**
 * AS-09 (antsia#179) — l'annonce d'une association part SANS acteur, sans titre ni contenu : toute
 * diffusion du genre `association_announcement` (`enqueueFanout`) ne porte que le réseau, le genre,
 * le sujet (la publication, référence seule) et la source des destinataires.
 */
const ANNOUNCEMENT_FANOUT_FIELDS = new Set(["networkId", "kind", "subject", "source"])
function announcementFanoutFindings(file: string, text: string): string[] {
  const findings: string[] = []
  walk(parseSource(file, text), (node) => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== "enqueueFanout") return
    const input = node.arguments[1]
    if (!input || !ts.isObjectLiteralExpression(input)) return
    const kind = input.properties.find((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "kind")
    if (!kind || !ts.isPropertyAssignment(kind) || !ts.isStringLiteral(kind.initializer) || kind.initializer.text !== "association_announcement") return
    for (const property of input.properties) {
      // Un champ abrégé (`{ networkId }`) se juge par son nom ; un sujet abrégé ne se relit pas : refusé.
      if (ts.isShorthandPropertyAssignment(property)) {
        const name = property.name.text
        findings.push(...(!ANNOUNCEMENT_FANOUT_FIELDS.has(name) ? [`${file}: ${name}`] : name === "subject" ? [`${file}: sujet autre qu'une publication`] : []))
        continue
      }
      if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) { findings.push(`${file}: champ opaque`); continue }
      if (!ANNOUNCEMENT_FANOUT_FIELDS.has(property.name.text)) findings.push(`${file}: ${property.name.text}`)
      if (property.name.text === "subject") {
        const subject = property.initializer
        const onlyPost = ts.isObjectLiteralExpression(subject) && subject.properties.length === 1 && ts.isPropertyAssignment(subject.properties[0]!) && ts.isIdentifier(subject.properties[0].name) && subject.properties[0].name.text === "post"
        if (!onlyPost) findings.push(`${file}: sujet autre qu'une publication`)
      }
    }
  })
  return findings
}

describe("notification-payload-content", () => {
  it("AS-09 : voit un acteur, un titre ou un contenu ajouté à la diffusion d'une annonce", () => {
    expect(announcementFanoutFindings("x.ts", 'await enqueueFanout(ctx, { networkId, kind: "association_announcement", actorPersonId: me, subject: { post: id }, source, body })')).toEqual(["x.ts: actorPersonId", "x.ts: body"])
    expect(announcementFanoutFindings("x.ts", 'await enqueueFanout(ctx, { networkId, kind: "association_announcement", subject: { post: id, title: t }, source })')).toEqual(["x.ts: sujet autre qu'une publication"])
    expect(announcementFanoutFindings("x.ts", 'await enqueueFanout(ctx, { networkId, kind: "page_post", actorPersonId: me, subject: { post: id }, source })')).toEqual([])
  })
  it("AS-09 : les annonces réelles partent sans acteur ni contenu, et il en existe une", () => {
    const files = listFiles(["convex"], [".ts"]).filter((file) => !isTestFile(file) && !file.includes("/_generated/"))
    const sources = files.map((file) => ({ file, text: readRepoFile(file) }))
    expect(sources.some(({ text }) => text.includes('kind: "association_announcement"'))).toBe(true)
    expect(sources.flatMap(({ file, text }) => announcementFanoutFindings(file, text))).toEqual([])
  })
  it("détecte un contenu ou un contact ajouté à la file, y compris derrière un index", () => {
    expect(illegalJobFields('const tables = { notificationDeliveryJobs: defineTable({ networkId: v.id("networks"), body: v.string(), email: v.string() }).index("by_at", ["createdAt"]) }')).toEqual(["body", "email"])
  })
  it("aucun contenu ni contact dans les jobs réels", () => {
    expect(illegalJobFields(readRepoFile("convex/modules/notifications/tables.ts"))).toEqual([])
  })
  it("voit une copie de texte social dans un transport", () => {
    expect(unsafeTransportCopy("const payload = { title: post.title, body: message.text };")).toEqual(["title", "body"])
  })
  it("les titres/corps du transport ne viennent que de la marque et du compteur neutre", () => {
    expect(unsafeTransportCopy(readRepoFile("convex/modules/notifications/transports.ts"))).toEqual([])
    expect(readRepoFile("convex/modules/notifications/transports.ts")).toContain("isNeutralNotificationPayload(payload)")
    expect(readRepoFile("convex/modules/notifications/digest.ts")).toContain("neutralNotificationMessage(current.payload.locale, current.payload.count)")
  })
  it("le transport natif garde une enveloppe fermée sans identité, contenu ou jeton média", () => {
    const source = readRepoFile("convex/modules/notifications/transports.ts")
    expect(source).toContain("isNativeCallPushPayload")
    expect(source).toContain("voip")
    expect(illegalJobFields('const tables = { notificationDeliveryJobs: defineTable({ nativeBindingId: v.string(), sessionGeneration: v.string(), nativeExpiresAt: v.number(), callerName: v.string() }) }')).toEqual(["callerName"])
  })
})
