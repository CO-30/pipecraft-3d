/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * pdf.js の文字の対応表（CMap）と標準フォントを pdfjs/ に置く（src/import/pdfOptions.ts）。
 * 日本語の図面 PDF はフォントを埋め込まず対応表に頼っていることが多く、無いと文字が読めない
 */
function pdfjsData(): Plugin {
  const dirs = ['cmaps', 'standard_fonts']
  const root = join('node_modules', 'pdfjs-dist')
  return {
    name: 'pdfjs-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = req.url?.match(/\/pdfjs\/(cmaps|standard_fonts)\/([\w.-]+)(?:\?.*)?$/)
        const f = m && join(root, m[1], m[2])
        if (!f || !existsSync(f)) return next()
        res.setHeader('Content-Type', 'application/octet-stream')
        createReadStream(f).pipe(res)
      })
    },
    generateBundle() {
      for (const d of dirs) for (const n of readdirSync(join(root, d))) {
        if (/\.(bcmap|pfb|ttf)$/.test(n)) this.emitFile({ type: 'asset', fileName: `pdfjs/${d}/${n}`, source: readFileSync(join(root, d, n)) })
      }
    },
  }
}

/** 日本語の図面に使う対応表（オフラインでも読めるよう Service Worker に入れる。中国語・韓国語のものは入れない） */
const JP_CMAPS = readdirSync(join('node_modules', 'pdfjs-dist', 'cmaps'))
  .filter((n) => /\.bcmap$/.test(n) && /JIS|RKSJ|Japan1|90ms|90pv|83pv|EUC-|Hankaku|Hiragana|Katakana|Roman|WP-Symbol|NWP|Add-|Ext-|^[HV]\.bcmap$/i.test(n) && !/GB|CNS|KSC|Kor|B5|ETen|HKscs/i.test(n))

export default defineConfig(({ mode }) => ({
  // いま動いている版を画面で確かめられるように（更新が届いていないときの切り分け用）
  define: { __BUILD_STAMP__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  // GitHub Pages のサブパス（/pipecraft-3d/）でもそのまま動くよう相対パス
  base: './',
  plugins: [
    react(),
    pdfjsData(),
    VitePWA({
      // E2E ビルドでは Service Worker を無効にする（テストの再読み込みでキャッシュが残らないように）
      disable: mode === 'e2e',
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'PipeCraft 3D',
        short_name: 'PipeCraft',
        description: '建物と配管・配線を指で描いて数量を集計する積算支援アプリ',
        lang: 'ja',
        display: 'standalone',
        start_url: '.',
        scope: '.',
        background_color: '#ffffff',
        theme_color: '#1e3a8a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,webmanifest,ttf,pfb,xlsx,pdf,wasm}', ...JP_CMAPS.map((n) => `pdfjs/cmaps/${n}`)],
        maximumFileSizeToCacheInBytes: 5_000_000,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: { include: ['src/**/*.test.{ts,tsx}'] },
}))
