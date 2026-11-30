/**
 * PA8 : portée Nationale, province et mot-dièse, même garde et carte que le fil membre.
 *
 * SD-12 : la page d'un mot-dièse (`tagFeed`) et la suggestion de mots (`tagSuggest`) lisent
 * l'index des mots-dièse (`postTags`), une RÉFÉRENCE sans droit : chaque ligne relit sa
 * publication, puis la garde de lecture (`canSeePostDoc`) et le déréférencement judiciaire ;
 * refus indistinct (une page vide, une suggestion absente). Le National filtré par un mot lit
 * le même index, sous la même forme qu'avant.
 */
import { PROVINCE_SLUGS } from "@antsia/social-domain/provinces"
import { hashtagPrefixBounds, isTagIndexable, normalizeHashtag, normalizeHashtagPrefix } from "@antsia/social-domain/richText"
import { paginationOptsValidator } from "convex/server"
import { v } from "convex/values"

import type { Doc } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { notFound } from "../../lib/errors"
import { networkQuery } from "../../lib/functions"
import { literals } from "../../lib/validators"
import { readerMarks } from "../marks/marks"
import { judicialDelistReader } from "../moderation/judicialHolds"
import { canSeePostDoc, type ReaderContext } from "../posts/access"
import { hasNativePostAuthor } from "../posts/nativeAuthor"
import { enrichment, feedItemValidator, readerOf, SEARCH_QUERY_MAX, SEARCH_QUERY_MIN, toFeedItem, type FeedItem } from "../posts/posts"

/** Lignes lues au plus par page (index des publications ou des mots-dièse) : la page se borne AVANT la garde. */
const DISCOVERY_PAGE_ROWS = 30
/** Suggestions de mots rendues au plus. */
const TAG_SUGGEST_MAX = 8
/** Sauts d'index au plus pour une suggestion : des mots refusés par la garde ne font pas lire sans fin. */
const TAG_SUGGEST_PROBES = TAG_SUGGEST_MAX * 3

const feedPageValidator = v.object({ page: v.array(feedItemValidator), isDone: v.boolean(), continueCursor: v.string() })
type FeedPage = { page: FeedItem[]; isDone: boolean; continueCursor: string }
type DelistReader = Awaited<ReturnType<typeof judicialDelistReader>>
type ReadCtx = Pick<QueryCtx, "db">

/** Une page vide et close : requête refusée ou trop courte, sans balayage. */
const CLOSED_PAGE: FeedPage = { page: [], isDone: true, continueCursor: "" }

/** Le mot saisi, coupé à la longueur d'une requête, puis ramené à la clé de l'index ; `null` s'il n'en est pas un. */
function tagOf(raw: string): string | null {
  return normalizeHashtag([...raw].slice(0, SEARCH_QUERY_MAX).join(""))
}

/** Les lignes d'un mot lisibles d'ici : celles du réseau, ou celles lues depuis la racine. */
function tagRows(ctx: ReadCtx, network: Doc<"networks">, tag: string) {
  return network.kind === "root"
    ? ctx.db.query("postTags").withIndex("by_root_tag_publishedAt", (q) => q.eq("onRoot", true).eq("tag", tag))
    : ctx.db.query("postTags").withIndex("by_network_tag_publishedAt", (q) => q.eq("networkId", network._id).eq("tag", tag))
}

/**
 * Le premier mot de la plage `[lower, upper)` qui suit `after` (exclu), lisible d'ici : un saut
 * d'index, une ligne lue. `null` : la plage est épuisée.
 */
async function nextTagAfter(ctx: ReadCtx, network: Doc<"networks">, bounds: { lower: string; upper: string }, after: string | null): Promise<string | null> {
  const row =
    network.kind === "root"
      ? await ctx.db
          .query("postTags")
          .withIndex("by_root_tag_publishedAt", (q) => (after === null ? q.eq("onRoot", true).gte("tag", bounds.lower).lt("tag", bounds.upper) : q.eq("onRoot", true).gt("tag", after).lt("tag", bounds.upper)))
          .first()
      : await ctx.db
          .query("postTags")
          .withIndex("by_network_tag_publishedAt", (q) =>
            after === null ? q.eq("networkId", network._id).gte("tag", bounds.lower).lt("tag", bounds.upper) : q.eq("networkId", network._id).gt("tag", after).lt("tag", bounds.upper),
          )
          .first()
  return row?.tag ?? null
}

/** La publication d'une ligne d'index, relue : encore publiée, publique et porteuse du mot ; sinon `null`. */
async function taggedPost(ctx: ReadCtx, row: Doc<"postTags">): Promise<Doc<"posts"> | null> {
  const post = await ctx.db.get(row.postId)
  if (!post || !isTagIndexable(post) || !(post.tags ?? []).includes(row.tag)) return null
  return post
}

/**
 * L'admission d'une publication dans une lecture de DÉCOUVERTE (National, province, mot-dièse) :
 * audience publique, non déréférencée, LA garde de lecture, puis ce que le lecteur a choisi de ne
 * plus voir (masquage, sourdine — c'est un fil). Une publication de page échappe à la sourdine
 * d'une personne, pas au masquage.
 */
async function admitsDiscoveryPost(ctx: ReadCtx, reader: ReaderContext, post: Doc<"posts">, delisted: DelistReader): Promise<boolean> {
  if (post.audience !== "public" || (await delisted("post", post._id)) || !(await canSeePostDoc(ctx, reader, post))) return false
  const hidden = await ctx.db
    .query("postMarks")
    .withIndex("by_network_person_kind_post", (q) => q.eq("networkId", reader.network._id).eq("personId", reader.personId).eq("kind", "hidden").eq("postId", post._id))
    .unique()
  if (hidden) return false
  if (post.pageId === undefined) {
    if (!hasNativePostAuthor(post)) return false
    const muted = await ctx.db
      .query("mutes")
      .withIndex("by_network_person_muted", (q) => q.eq("networkId", reader.network._id).eq("personId", reader.personId).eq("mutedPersonId", post.authorPersonId))
      .unique()
    if (muted) return false
  }
  return true
}

/** Les cartes d'une page de découverte : la publication de l'auteur lui revient (« own »), le reste se découvre. */
async function discoveryItems(ctx: QueryCtx & { person: Doc<"persons">; network: Doc<"networks"> }, posts: readonly Doc<"posts">[]): Promise<FeedItem[]> {
  const reader = readerOf(ctx)
  const enriched = enrichment(ctx, await readerMarks(ctx, ctx.network._id, ctx.person._id))
  const items: FeedItem[] = []
  for (const post of posts) items.push(await toFeedItem(ctx, post, reader, post.pageId === undefined && post.authorPersonId === ctx.person._id ? "own" : "public", enriched))
  return items
}

/** Les bornes d'une page de lignes : trente au plus, lues comme servies. */
function boundedOptions<Options extends { numItems: number }>(options: Options) {
  const asked = Math.trunc(options.numItems)
  return { ...options, numItems: Number.isFinite(asked) ? Math.min(DISCOVERY_PAGE_ROWS, Math.max(1, asked)) : DISCOVERY_PAGE_ROWS, maximumRowsRead: DISCOVERY_PAGE_ROWS, maximumBytesRead: 1_048_576 }
}

/** National contient uniquement l'audience publique, native ou explicitement venue d'un enfant. */
export const rootFeed = networkQuery({
  args: { paginationOpts: paginationOptsValidator, province: v.optional(literals(PROVINCE_SLUGS)), tag: v.optional(v.string()) },
  returns: feedPageValidator,
  handler: async (ctx, args): Promise<FeedPage> => {
    if (ctx.network.kind !== "root") return notFound()
    const options = boundedOptions(args.paginationOpts)
    const reader = readerOf(ctx)
    // SU01h : une publication déréférencée sur ordre du juge sort de Découvrir, sans être supprimée.
    const delisted = await judicialDelistReader(ctx)
    const posts: Doc<"posts">[] = []
    // SD-12 : un mot donné se lit par l'index des mots-dièse, pas par une fenêtre filtrée en mémoire.
    const asked = args.tag?.trim() ?? ""
    if (asked.length > 0) {
      const tag = tagOf(asked)
      if (tag === null) return CLOSED_PAGE
      const result = await tagRows(ctx, ctx.network, tag).order("desc").paginate(options)
      for (const row of result.page) {
        const post = await taggedPost(ctx, row)
        if (post === null || (args.province !== undefined && post.province !== args.province)) continue
        if (await admitsDiscoveryPost(ctx, reader, post, delisted)) posts.push(post)
      }
      return { page: await discoveryItems(ctx, posts), isDone: result.isDone, continueCursor: result.continueCursor }
    }
    const result = args.province === undefined
      ? await ctx.db.query("posts").withIndex("by_root_status_publishedAt", (q) => q.eq("onRoot", true).eq("status", "published")).order("desc").paginate(options)
      : await ctx.db.query("posts").withIndex("by_root_province_status_publishedAt", (q) => q.eq("onRoot", true).eq("province", args.province).eq("status", "published")).order("desc").paginate(options)
    for (const post of result.page) if (await admitsDiscoveryPost(ctx, reader, post, delisted)) posts.push(post)
    return { page: await discoveryItems(ctx, posts), isDone: result.isDone, continueCursor: result.continueCursor }
  },
})

/**
 * SD-12 — la PAGE d'un mot-dièse, dans le réseau lu (à la racine : ses natives et les `root` de
 * tous les réseaux ; dans un réseau fermé : les siennes seules). Du plus récent au plus ancien,
 * par l'index des mots-dièse : trente lignes lues au plus par page, chacune relue et jugée. Une
 * page filtrée peut être vide sans être la dernière : le curseur continue. Masquage et sourdine
 * s'appliquent (c'est un fil). Un mot qui n'en est pas un rend une page vide et close.
 */
export const tagFeed = networkQuery({
  args: { tag: v.string(), paginationOpts: paginationOptsValidator },
  returns: feedPageValidator,
  handler: async (ctx, args): Promise<FeedPage> => {
    const tag = tagOf(args.tag)
    if (tag === null) return CLOSED_PAGE
    const reader = readerOf(ctx)
    const delisted = await judicialDelistReader(ctx)
    const result = await tagRows(ctx, ctx.network, tag).order("desc").paginate(boundedOptions(args.paginationOpts))
    const posts: Doc<"posts">[] = []
    for (const row of result.page) {
      const post = await taggedPost(ctx, row)
      if (post !== null && (await admitsDiscoveryPost(ctx, reader, post, delisted))) posts.push(post)
    }
    return { page: await discoveryItems(ctx, posts), isDone: result.isDone, continueCursor: result.continueCursor }
  },
})

/**
 * SD-12 — les mots-dièse qui commencent par un début saisi, dans l'ordre alphabétique, huit au
 * plus : par SAUTS D'INDEX (un mot, puis le premier mot suivant), jamais par un balayage des
 * publications. Un mot n'est suggéré que si sa publication la PLUS RÉCENTE passe la garde du
 * lecteur (et n'est pas déréférencée) : une suggestion ne dit jamais l'existence d'une
 * publication que le lecteur ne peut pas lire. Aucun nombre : ni publications, ni lecteurs.
 */
export const tagSuggest = networkQuery({
  args: { prefix: v.string(), limit: v.optional(v.number()) },
  returns: v.array(v.object({ tag: v.string() })),
  handler: async (ctx, args) => {
    const prefix = normalizeHashtagPrefix([...args.prefix].slice(0, SEARCH_QUERY_MAX).join(""))
    if (prefix === null || [...prefix].length < SEARCH_QUERY_MIN) return []
    const asked = Math.trunc(args.limit ?? TAG_SUGGEST_MAX)
    const limit = Number.isFinite(asked) ? Math.min(TAG_SUGGEST_MAX, Math.max(1, asked)) : TAG_SUGGEST_MAX
    const bounds = hashtagPrefixBounds(prefix)
    const reader = readerOf(ctx)
    const delisted = await judicialDelistReader(ctx)
    const found: { tag: string }[] = []
    let after: string | null = null
    for (let probe = 0; probe < TAG_SUGGEST_PROBES && found.length < limit; probe++) {
      const tag = await nextTagAfter(ctx, ctx.network, bounds, after)
      if (tag === null) break
      after = tag
      const latest = await tagRows(ctx, ctx.network, tag).order("desc").first()
      const post = latest === null ? null : await taggedPost(ctx, latest)
      if (post !== null && !(await delisted("post", post._id)) && (await canSeePostDoc(ctx, reader, post))) found.push({ tag })
    }
    return found
  },
})
