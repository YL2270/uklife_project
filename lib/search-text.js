// lib/search-text.js
// 全文搜尋用：把 Notion blocks 轉成純文字
// build 腳本（scripts/build-search-index.mjs）和搜尋 API 共用
// 注意：這個檔不能 import 任何 JSX / "@/..." 路徑，因為 build 腳本是純 Node 執行

const URL_RE = /https?:\/\/\S+/g

// 會帶文字內容的 block 類型
const TEXT_BLOCK_TYPES = [
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
  "bulleted_list_item",
  "numbered_list_item",
  "quote",
  "callout",
  "toggle",
  "to_do",
]

function richTextToPlain(richText) {
  if (!Array.isArray(richText)) return ""
  return richText.map((t) => t?.plain_text || "").join("")
}

// 單一 block → 純文字（不含子 block）
function blockToPlain(block) {
  const type = block?.type
  if (!type) return ""
  const data = block[type] || {}

  if (TEXT_BLOCK_TYPES.includes(type)) return richTextToPlain(data.rich_text)
  if (type === "table_row") return (data.cells || []).map(richTextToPlain).join(" ")
  if (type === "image" || type === "video" || type === "embed" || type === "bookmark") {
    return richTextToPlain(data.caption)
  }
  return ""
}

// blocks（可含 .children）→ 一整串純文字，網址拿掉、空白壓縮
export function blocksToPlainText(blocks) {
  const parts = []
  const walk = (list) => {
    for (const b of list || []) {
      const text = blockToPlain(b)
      if (text) parts.push(text)
      if (Array.isArray(b.children)) walk(b.children)
    }
  }
  walk(blocks)
  return parts.join(" ").replace(URL_RE, " ").replace(/\s+/g, " ").trim()
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Notion 限速 3 req/s；遇到 429 / 5xx 自動重試
async function withRetry(fn, tries = 5) {
  for (let i = 0; i < tries; i++) {
    try {
      return await fn()
    } catch (err) {
      const status = err?.status
      const retryable = status === 429 || (status >= 500 && status < 600) || err?.code === "notionhq_client_request_timeout"
      if (!retryable || i === tries - 1) throw err
      await sleep(1000 * (i + 1))
    }
  }
}

async function fetchAllBlocks(notion, blockId) {
  const all = []
  let cursor
  while (true) {
    const res = await withRetry(() =>
      notion.blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 })
    )
    for (const block of res.results) {
      all.push(block)
      // 有子層的 block（toggle、column、table 等）往下抓；子頁面不抓
      if (block.has_children && block.type !== "child_page" && block.type !== "child_database") {
        block.children = await fetchAllBlocks(notion, block.id)
      }
    }
    if (!res.has_more) break
    cursor = res.next_cursor
  }
  return all
}

// 抓一篇文章的全文純文字
export async function fetchPostPlainText(notion, pageId) {
  const blocks = await fetchAllBlocks(notion, pageId)
  return blocksToPlainText(blocks)
}

// 小工具：限制同時進行的數量（避免撞 Notion 限速）
export async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return results
}
