/**
 * 見積書・数量表の PDF（A4 縦）。日本語フォント（JIS X 0208 の文字にサブセット化済み）を埋め込む。
 * pdf-lib の subset: true は日本語の字形が欠ける不具合があるため使わない（PDF は約1.3MB）。
 * フォントのバイト列は呼び出し側が渡す（ブラウザ: fetch、テスト: ファイル）。
 */
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { dateJa, DISCLAIMER, yen, type Cell, type Report, type Table } from './report';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 40;
const BLACK = rgb(0.1, 0.1, 0.12);
const GRAY = rgb(0.45, 0.45, 0.5);
const LINE = rgb(0.75, 0.77, 0.8);
const HEAD_BG = rgb(0.93, 0.95, 0.98);

type Ctx = { pdf: PDFDocument; font: PDFFont; page: PDFPage; y: number; title: string };

const fmtNum = (v: number) => (Number.isInteger(v) ? v.toLocaleString('ja-JP') : v.toLocaleString('ja-JP', { maximumFractionDigits: 3 }));
const cellText = (c: Cell, money: boolean) => (typeof c === 'number' ? (money ? yen(c) : fmtNum(c)) : c);

function fit(font: PDFFont, text: string, size: number, width: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t + '…', size) > width) t = t.slice(0, -1);
  return t + '…';
}

/**
 * 幅に収まるように折り返す（改行も行の区切り）。maxLines を超える分は最後の行を「…」で切る。
 * 2 行目からは indent だけ下げる（「支払条件：」の後ろにそろえる）
 */
export function wrapText(font: PDFFont, text: string, size: number, width: number, maxLines: number, indent = 0): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/).map((p) => p.trim()).filter(Boolean)) {
    let rest = para;
    while (rest) {
      const w = lines.length ? width - indent : width;
      let n = rest.length;
      while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > w) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
  }
  if (lines.length <= maxLines) return lines;
  const w = maxLines > 1 ? width - indent : width;
  let last = lines[maxLines - 1];
  while (last.length > 1 && font.widthOfTextAtSize(`${last}…`, size) > w) last = last.slice(0, -1);
  return [...lines.slice(0, maxLines - 1), `${last}…`];
}

function newPage(c: Ctx, title: string) {
  c.page = c.pdf.addPage(A4);
  c.title = title;
  c.y = A4[1] - MARGIN;
}

function text(c: Ctx, s: string, x: number, size: number, opts: { color?: ReturnType<typeof rgb>; right?: number; center?: boolean } = {}) {
  let px = x;
  const w = c.font.widthOfTextAtSize(s, size);
  if (opts.right !== undefined) px = opts.right - w;
  if (opts.center) px = (A4[0] - w) / 2;
  c.page.drawText(s, { x: px, y: c.y - size, size, font: c.font, color: opts.color ?? BLACK });
}

function heading(c: Ctx, s: string) {
  ensure(c, 40);
  text(c, s, MARGIN, 14);
  c.y -= 24;
}

function ensure(c: Ctx, h: number) {
  if (c.y - h < MARGIN + 24) newPage(c, c.title);
}

/** widths は比率。money[i] の列は円表記 */
function table(c: Ctx, t: Pick<Table, 'head' | 'rows' | 'numeric'>, widths: number[], money: boolean[] = []) {
  const size = 8.5, rowH = 16;
  const total = widths.reduce((a, b) => a + b, 0);
  const W = A4[0] - MARGIN * 2;
  const ws = widths.map((w) => (w / total) * W);
  const drawRow = (cells: Cell[], head: boolean) => {
    ensure(c, rowH + (head ? 0 : rowH));
    if (head) c.page.drawRectangle({ x: MARGIN, y: c.y - rowH, width: W, height: rowH, color: HEAD_BG });
    let x = MARGIN;
    cells.forEach((cell, i) => {
      const s = fit(c.font, cellText(cell, !!money[i] && !head), size, ws[i] - 6);
      const right = !head && t.numeric[i];
      const yy = c.y;
      c.y -= (rowH - size) / 2;
      text(c, s, x + 3, size, right ? { right: x + ws[i] - 3 } : {});
      c.y = yy;
      x += ws[i];
    });
    c.page.drawLine({ start: { x: MARGIN, y: c.y - rowH }, end: { x: MARGIN + W, y: c.y - rowH }, thickness: 0.5, color: LINE });
    c.y -= rowH;
  };
  drawRow(t.head, true);
  for (const r of t.rows) {
    if (c.y - rowH < MARGIN + 24) { newPage(c, c.title); drawRow(t.head, true); }
    drawRow(r, false);
  }
  c.y -= 10;
}

/** customer＝お客様に渡す見積書だけ／internal＝社内用（数量表・器具・ます・要確認・注意書きつき） */
export type PdfAudience = 'customer' | 'internal';

/** 見積書の上の欄: 左＝宛名・工事の欄、右＝作成日・発行者の欄。2つの欄は重ならない幅にそろえる */
const LEFT_W = 280;
const RIGHT_W = 215;
const SEAL = 42;

export async function buildPdf(r: Report, fontBytes: Uint8Array | ArrayBuffer, audience: PdfAudience): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: false });
  pdf.setTitle(`${r.meta.name} 見積書${audience === 'internal' ? '（社内用）' : ''}`);
  pdf.setCreator('PipeCraft 3D');
  pdf.setCreationDate(r.meta.date);
  const c: Ctx = { pdf, font, page: pdf.addPage(A4), y: A4[1] - MARGIN, title: '見積書' };
  const s = r.settings;
  const right = A4[0] - MARGIN;

  // ---- 見積書 ----
  if (audience === 'internal') {
    text(c, '社内用（数量表・要確認つき）お客様には見積書用の PDF をお渡しください', MARGIN, 8, { color: GRAY });
    c.y -= 14;
  }
  text(c, '御 見 積 書', 0, 22, { center: true });
  c.y -= 40;
  const top = c.y;
  // 左の欄
  const sama = '　様';
  text(c, `${fit(font, s.client ?? '', 14, LEFT_W - font.widthOfTextAtSize(sama, 14))}${sama}`, MARGIN, 14);
  c.y -= 26;
  const info: [string, string | undefined][] = [
    ['工事名', s.title || r.meta.name], ['現場名', r.meta.name], ['住所', r.meta.address], ['有効期限', s.validity], ['支払条件', s.payment],
  ];
  for (const [k, v] of info) {
    if (!v?.trim()) continue;
    const label = `${k}：`;
    const indent = font.widthOfTextAtSize(label, 10);
    // 工事名・住所・支払条件などは 2 行まで（改行も 2 行目へ）。2 行目は「：」の後ろにそろえる
    wrapText(font, `${label}${v.trim()}`, 10, LEFT_W, 2, indent).forEach((line, i) => {
      text(c, line, MARGIN + (i ? indent : 0), 10);
      c.y -= 15;
    });
    c.y -= 1;
  }
  const left = c.y;
  // 右の欄
  c.y = top;
  const rightLine = (t: string) => { text(c, fit(font, t.replace(/\s*\r?\n\s*/g, ' '), 10, RIGHT_W), 0, 10, { right }); c.y -= 15; };
  rightLine(`作成日：${dateJa(r.meta.date)}`);
  if (s.quoteNo?.trim()) rightLine(`見積番号：${s.quoteNo.trim()}`);
  c.y -= 4;
  if (s.issuer) for (const line of s.issuer.split('\n').filter((l) => l.trim()).slice(0, 4)) rightLine(line);
  if (s.regNo?.trim()) rightLine(`登録番号：${s.regNo.trim()}`);
  if (s.seal) {
    c.y -= 4;
    c.page.drawRectangle({ x: right - SEAL, y: c.y - SEAL, width: SEAL, height: SEAL, borderColor: BLACK, borderWidth: 0.8 });
    const yy = c.y;
    c.y -= (SEAL - 9) / 2;
    text(c, '印', right - SEAL / 2 - font.widthOfTextAtSize('印', 9) / 2, 9, { color: GRAY });
    c.y = yy - SEAL;
  }
  c.y = Math.min(left, c.y) - 10;
  // 合計金額の枠
  c.page.drawRectangle({ x: MARGIN, y: c.y - 34, width: A4[0] - MARGIN * 2, height: 34, borderColor: BLACK, borderWidth: 1 });
  c.y -= 9;
  text(c, '御見積金額（税込）', MARGIN + 10, 12);
  text(c, yen(r.est.total), 0, 16, { right: A4[0] - MARGIN - 12 });
  c.y -= 40;
  text(c, '下記のとおり御見積申し上げます。', MARGIN, 9, { color: GRAY });
  c.y -= 18;

  const widths = [26, 26, 10, 7, 13, 15];
  for (const q of r.quote) {
    ensure(c, 50);
    text(c, `■ ${q.section}`, MARGIN, 10);
    c.y -= 15;
    table(c, { head: ['項目', '仕様', '数量', '単位', '単価', '金額'], rows: q.rows, numeric: [false, false, true, false, true, true] }, widths, [false, false, false, false, true, true]);
  }
  ensure(c, r.totals.length * 16 + 10);
  for (const [k, v] of r.totals) {
    const big = k === '合計';
    text(c, k, A4[0] - MARGIN - 250, big ? 11 : 10);
    text(c, yen(v), 0, big ? 11 : 10, { right: A4[0] - MARGIN - 3 });
    c.y -= big ? 18 : 15;
  }
  if (s.note) {
    c.y -= 6;
    ensure(c, 40);
    text(c, '備考', MARGIN, 10);
    c.y -= 15;
    for (const line of s.note.split('\n')) { ensure(c, 14); text(c, fit(font, line, 9, A4[0] - MARGIN * 2), MARGIN, 9); c.y -= 13; }
  }

  if (audience === 'customer') {
    footer(pdf, font, false);
    return pdf.save();
  }

  // ---- 数量表・部品一覧（社内用） ----
  newPage(c, '数量表');
  heading(c, `${r.tables[0].title}（${r.meta.name}）`);
  table(c, r.tables[0], [12, 18, 10, 12, 11, 11, 10, 11]);
  heading(c, r.tables[1].title);
  table(c, r.tables[1], [22, 30, 10, 38]);
  if (r.tables[2].rows.length) {
    heading(c, r.tables[2].title);
    table(c, r.tables[2], [22, 18, 9, 7, 44]);
  }
  if (r.equipment.rows.length) {
    heading(c, r.equipment.title);
    table(c, r.equipment, [22, 18, 9, 7, 44]);
  }
  if (r.issues.rows.length) {
    heading(c, `${r.issues.title}（${r.issues.rows.length}件）`);
    table(c, r.issues, [18, 82]);
  }

  footer(pdf, font, true);
  return pdf.save();
}

/** ページ番号。社内用だけ積算ツールの注意書きを付ける（お客様用には載せない） */
function footer(pdf: PDFDocument, font: PDFFont, disclaimer: boolean) {
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const size = 7.5;
    const no = `${i + 1} / ${pages.length}`;
    p.drawText(no, { x: A4[0] - MARGIN - font.widthOfTextAtSize(no, size), y: MARGIN - 18, size, font, color: GRAY });
    if (disclaimer) p.drawText(fit(font, DISCLAIMER, size, A4[0] - MARGIN * 2 - 50), { x: MARGIN, y: MARGIN - 18, size, font, color: GRAY });
  });
}
