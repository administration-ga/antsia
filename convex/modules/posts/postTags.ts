/**
 * SD-12 (propre au moteur) — l'écrivain UNIQUE de l'index des mots-dièse (`postTags`).
 *
 * L'index est une RÉFÉRENCE dérivée de la publication : une ligne par mot-dièse d'une publication
 * PUBLIÉE d'audience PUBLIQUE (`isTagIndexable`), dans son réseau, avec sa lecture depuis la
 * racine (`onRoot`) et sa date. Il ne porte aucun droit : chaque lecture relit la publication et
 * sa garde (`discovery.tagFeed`, `discovery.tagSuggest`).
 *
 * `syncPostTags` est IDEMPOTENTE : elle relit la publication, calcule l'état voulu, le confronte
 * aux lignes écrites (`by_post`) et ne touche que l'écart. Rejouée, elle n'écrit rien. Elle est
 * appelée à chaque point où une publication change ce que l'index en dit : création
 * (`writePost`), modification (`posts.edit`, `pages.editPagePost`), publication fédérée
 * (`applyAdministrativePost`), retrait (`markPostRemoved`), rétablissement par la modération,
 * retrait de la lecture depuis la racine (`withdrawPostRootVisibility`), et le remplissage
 * (`migrations:backfillPostTags`). Une publication effacée emporte ses lignes par l'effacement
 * (`dataPolicies`, parent `postId`) ; relue absente, la publication n'en garde aucune.
 */
import { HASHTAG_MAX_PER_POST, isTagIndexable } from "@antsia/social-domain/richText"

import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"

/**
 * Lignes écrites relues pour une publication : dix mots au plus (`HASHTAG_MAX_PER_POST`), avec
 * une marge pour des lignes d'avant un changement de borne, toujours retirées par l'écart.
 */
const POST_TAG_ROWS_READ = HASHTAG_MAX_PER_POST * 4

/** Ce qu'une ligne d'index dit d'une publication (hors identifiant de la publication). */
export type PostTagRow = { networkId: Id<"networks">; onRoot: boolean; tag: string; publishedAt: number }

/** L'état VOULU de l'index pour une publication relue (absente : aucune ligne). */
export function desiredPostTags(post: Doc<"posts"> | null): PostTagRow[] {
  if (post === null || !isTagIndexable(post)) return []
  const tags = [...new Set(post.tags ?? [])].slice(0, HASHTAG_MAX_PER_POST)
  return tags.map((tag) => ({ networkId: post.networkId, onRoot: post.onRoot === true, tag, publishedAt: post.publishedAt }))
}

function sameRow(row: Doc<"postTags">, wanted: PostTagRow): boolean {
  return row.networkId === wanted.networkId && row.onRoot === wanted.onRoot && row.tag === wanted.tag && row.publishedAt === wanted.publishedAt
}

/** Contrôle de livraison en lecture seule. Sonder aussi l'index permet de détecter les lignes orphelines. */
export async function inspectPostTagSample(ctx: QueryCtx) {
  const sampleSize = 8
  const [firstPosts, lastPosts, firstRows, lastRows] = await Promise.all([
    ctx.db.query("posts").order("asc").take(sampleSize),
    ctx.db.query("posts").order("desc").take(sampleSize),
    ctx.db.query("postTags").order("asc").take(sampleSize),
    ctx.db.query("postTags").order("desc").take(sampleSize),
  ])
  const cachedPosts = new Map([...firstPosts, ...lastPosts].map((post) => [post._id, post]))
  const ids = new Set([...cachedPosts.keys(), ...firstRows.map((row) => row.postId), ...lastRows.map((row) => row.postId)])
  let postsChecked = 0
  let rowsChecked = 0
  let mismatches = 0
  for (const id of ids) {
    const post = cachedPosts.get(id) ?? await ctx.db.get(id)
    if (post) postsChecked += 1
    const wanted = desiredPostTags(post)
    // Une ligne supplémentaire suffit à repérer un excédent, même sur un index incohérent.
    const written = await ctx.db.query("postTags").withIndex("by_post", (q) => q.eq("postId", id)).take(HASHTAG_MAX_PER_POST + 1)
    rowsChecked += written.length
    if (written.length !== wanted.length || !wanted.every((tag) => written.some((row) => sameRow(row, tag)))) {
      mismatches += 1
    }
  }
  return { postsChecked, rowsChecked, mismatches }
}

/**
 * Aligne l'index sur la publication relue. Rend l'écart appliqué (lignes insérées et retirées) :
 * zéro et zéro au rejeu.
 */
export async function syncPostTags(ctx: Pick<MutationCtx, "db">, postId: Id<"posts">): Promise<{ inserted: number; deleted: number }> {
  const post = await ctx.db.get(postId)
  const wanted = desiredPostTags(post)
  const written = await ctx.db.query("postTags").withIndex("by_post", (q) => q.eq("postId", postId)).take(POST_TAG_ROWS_READ)
  const missing = new Map(wanted.map((row) => [row.tag, row]))
  let deleted = 0
  for (const row of written) {
    const keep = missing.get(row.tag)
    // Une ligne identique se garde (une seule fois) ; toute autre forme se retire.
    if (keep !== undefined && sameRow(row, keep)) {
      missing.delete(row.tag)
      continue
    }
    await ctx.db.delete(row._id)
    deleted += 1
  }
  for (const row of missing.values()) await ctx.db.insert("postTags", { ...row, postId })
  return { inserted: missing.size, deleted }
}
