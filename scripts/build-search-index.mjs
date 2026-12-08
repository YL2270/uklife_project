// scripts/build-search-index.mjs
// 部署時（npm run build 之前）自動執行：
// 把所有文章的內文抓下來，存成 lib/search-index.json，給 /api/search 做全文搜尋
// 任何錯誤都不會讓部署失敗（會寫一份空的 index，搜尋退回「標題＋摘要＋標籤」）

import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "@notionhq/client"
import { fetchPostPlainText, mapWithConcurrency } from "../lib/search-text.js"

const POSTS_DB_ID = "21f65d1f6c1c8068a79fc22a0ef8abd8"
const OUT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "search-index.json")

async function writeIndex(posts) {
  const data = { generatedAt: new Date().toISOString(), posts }
  await writeFile(OUT_FILE, JSON.stringify(data))
  const kb = Math.round(Buffer.byteLength(JSON.stringify(data)) / 1024)
  console.log(`[search-index] wrote ${posts.length} posts (${kb} KB)`)
}

async function main() {
  if (!process.env.NOTION_API_KEY) {
    console.warn("[search-index] NOTION_API_KEY 沒設定，寫入空 index")
    return writeIndex([])
  }

  const notion = new Client({ auth: process.env.NOTION_API_KEY })
  const started = Date.now()

  // 1. 抓所有 Life + Book 文章
  const pages = []
  let cursor
  while (true) {
    const res = await notion.databases.query({
      database_id: POSTS_DB_ID,
      start_cursor: cursor,
      page_size: 100,
      filter: {
        or: [
          { property: "Status", status: { equals: "Life" } },
          { property: "Status", status: { equals: "Book" } },
        ],
      },
    })
    pages.push(...res.results)
    if (!res.has_more) break
    cursor = res.next_cursor
  }
  console.log(`[search-index] ${pages.length} 篇文章，開始抓內文…`)

  // 2. 逐篇抓內文（同時 3 篇，配合 Notion 限速）
  let failed = 0
  const posts = await mapWithConcurrency(pages, 3, async (page) => {
    try {
      const text = await fetchPostPlainText(notion, page.id)
      return { id: page.id, lastEdited: page.last_edited_time, text }
    } catch (err) {
      failed++
      console.warn(`[search-index] ${page.id} 失敗：${err.message}`)
      // lastEdited 設 null → 搜尋 API 會在執行時補抓這篇
      return { id: page.id, lastEdited: null, text: "" }
    }
  })

  await writeIndex(posts)
  console.log(`[search-index] 完成，耗時 ${Math.round((Date.now() - started) / 1000)} 秒，失敗 ${failed} 篇`)
}

main().catch(async (err) => {
  console.error("[search-index] 整體失敗，寫入空 index：", err.message)
  await writeIndex([])
})
