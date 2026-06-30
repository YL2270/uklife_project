import { clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs) {
  return twMerge(clsx(inputs))
}

const CLOUDINARY_WATERMARK =
  "l_lomuhhpnkawrifrw8la8,fl_relative,w_0.12,g_south_east,x_0.03,y_0.03,o_85"

// 顯示時即時在 Cloudinary 圖片右下角疊 logo 浮水印（原圖不動，CDN 快取）
export function withWatermark(url) {
  if (!url || typeof url !== "string") return url
  if (!url.includes("res.cloudinary.com")) return url // 非 Cloudinary 原樣返回
  if (!url.includes("/upload/")) return url
  if (url.includes("l_lomuhhpnkawrifrw8la8")) return url // 已疊過就不重複
  return url.replace("/upload/", `/upload/${CLOUDINARY_WATERMARK}/`)
}

export function generateSlug(text) {
  return text
    .toString()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w一-鿿-]/g, "")
    .replace(/--+/g, "-")
    .trim()
}

export function richTextToHTML(richTextArr) {
  if (!Array.isArray(richTextArr)) return ""
  return richTextArr
    .map((t) => {
      let text = t.plain_text || ""
      // Escape HTML entities
      text = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      if (t.annotations?.bold) text = `<strong>${text}</strong>`
      if (t.annotations?.italic) text = `<em>${text}</em>`
      if (t.annotations?.strikethrough) text = `<s>${text}</s>`
      if (t.annotations?.underline) text = `<u>${text}</u>`
      if (t.annotations?.code) text = `<code>${text}</code>`
      if (t.href) text = `<a href="${t.href}" target="_blank" rel="noopener noreferrer">${text}</a>`
      return text
    })
    .join("")
}

export function formatDate(dateStr) {
  try {
    return new Date(dateStr).toLocaleDateString("zh-TW", {
      year: "numeric",
      month: "long",
      day: "numeric",
    })
  } catch {
    return dateStr || ""
  }
}
