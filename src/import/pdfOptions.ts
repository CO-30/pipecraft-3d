/**
 * pdf.js に渡す「文字の対応表（CMap）・標準フォント」の場所。
 * 日本語の図面 PDF（Jw_cad → Mac のプレビュー などで書き出したもの）は、フォントを埋め込まず Adobe-Japan1 の対応表に頼っている。
 * これを渡さないと文字が 1 ページに数個しか読めず、縮尺・道路・器具の名前が読めない（2026-12-23 大底邸の実物の図面で判明）。
 * ブラウザ: ビルドで dist/pdfjs/ に置いたもの（vite.config.ts の pdfjsData）。テスト（Node）: node_modules の中
 */
export type PdfDataOptions = { cMapUrl: string; cMapPacked: true; standardFontDataUrl: string };

export function pdfDataOptions(): PdfDataOptions {
  const base = typeof document !== 'undefined'
    ? new URL('pdfjs/', document.baseURI).href
    : `${(globalThis as { process?: { cwd(): string } }).process?.cwd() ?? '.'}/node_modules/pdfjs-dist/`;
  return { cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/` };
}
