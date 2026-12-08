// app/api/search/route.js
// 全文搜尋：標題、標籤、摘要、內文都會搜
// 內文來源：
//   1. lib/search-index.json（部署時由 scripts/build-search-index.mjs 產生）
//   2. 部署後才新增 / 修改的文章 → 執行時補抓內文，並快取（同一版本只抓一次）

import { NextResponse } from "next/server"
import { unstable_cache } from "next/cache"
import { Client } from "@notionhq/client"
import { getPostsByCategory } from "../../../lib/db"
import { fetchPostPlainText, mapWithConcurrency } from "../../../lib/search-text"
import searchIndex from "../../../lib/search-index.json"

export const revalidate = 0
export const maxDuration = 60

const MAX_LIVE_FETCH = 15 // 每次搜尋最多補抓幾篇（避免逾時）
const MAX_RESULTS = 20

const notion = new Client({ auth: process.env.NOTION_API_KEY })

// 部署時建好的 index：id → { lastEdited, text }
const INDEX = new Map((searchIndex?.posts || []).map((p) => [p.id, p]))

// 單篇內文快取：key 含 lastEdited，文章一改就自動換新
const getCachedPlainText = unstable_cache(
  async (pageId, _lastEdited) => fetchPostPlainText(notion, pageId),
  ["post-plain-text-v1"],
  { revalidate: 60 * 60 * 24 * 30 }
)

// 補齊每篇的內文：index 新鮮就直接用；過期或沒有的，挑最近修改的補抓
async function attachBodies(posts) {
  const bodies = new Map()
  const needFetch = []

  for (const post of posts) {
    const entry = INDEX.get(post.id)
    if (entry) bodies.set(post.id, entry.text || "") // 先放舊內容當備用
    if (!entry || !entry.lastEdited || entry.lastEdited !== post.lastEdited) needFetch.push(post)
  }

  needFetch.sort((a, b) => String(b.lastEdited).localeCompare(String(a.lastEdited)))

  await mapWithConcurrency(needFetch.slice(0, MAX_LIVE_FETCH), 3, async (post) => {
    try {
      bodies.set(post.id, await getCachedPlainText(post.id, post.lastEdited || ""))
    } catch (err) {
      console.warn(`search: 補抓 ${post.id} 失敗`, err.message)
    }
  })

  return bodies
}

function makeSnippet(body, lowerBody, term) {
  const i = lowerBody.indexOf(term)
  if (i < 0) return null
  const start = Math.max(0, i - 30)
  const end = Math.min(body.length, i + term.length + 60)
  return (start > 0 ? "…" : "") + body.slice(start, end) + (end < body.length ? "…" : "")
}

export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const raw = searchParams.get("q")?.trim().toLowerCase() || ""
  // 空白分隔多個關鍵字，全部都要符合（例：「倫敦 下午茶」）
  const terms = [...new Set(raw.split(/\s+/).filter(Boolean))]

  if (terms.length === 0) {
    return NextResponse.json({ results: [] })
  }

  try {
    const [uklifePosts, bookPosts] = await Promise.all([
      getPostsByCategory("uklife"),
      getPostsByCategory("book-reviews"),
    ])
    const posts = [...uklifePosts, ...bookPosts]
    const bodies = await attachBodies(posts)

    const scored = []
    for (const post of posts) {
      const title = (post.title || "").toLowerCase()
      const tags = (post.tags || []).join(" ").toLowerCase()
      const excerpt = (post.excerpt || "").toLowerCase()
      const body = bodies.get(post.id) || ""
      const lowerBody = body.toLowerCase()

      let score = 0
      let snippet = null
      let allMatch = true

      for (const term of terms) {
        const inTitle = title.includes(term)
        const inTags = tags.includes(term)
        const inExcerpt = excerpt.includes(term)
        const inBody = lowerBody.includes(term)

        if (!inTitle && !inTags && !inExcerpt && !inBody) {
          allMatch = false
          break
        }
        if (inTitle) score += 10
        if (inTags) score += 6
        if (inExcerpt) score += 4
        if (inBody) {
          score += 1 + Math.min(lowerBody.split(term).length - 1, 5) * 0.2
          // 標題和摘要都沒有這個字 → 給內文片段，讓讀者看到為什麼會搜到
          if (!snippet && !inTitle && !inExcerpt) snippet = makeSnippet(body, lowerBody, term)
        }
      }

      if (allMatch) scored.push({ post, score, snippet })
    }

    const results = scored
      .sort((a, b) => b.score - a.score || String(b.post.published_at).localeCompare(String(a.post.published_at)))
      .slice(0, MAX_RESULTS)
      .map(({ post, snippet }) => ({
        id: post.id,
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        category: post.category,
        snippet,
      }))

    return NextResponse.json({ results })
  } catch (error) {
    console.error("Search failed:", error)
    return NextResponse.json({ results: [] })
  }
}
