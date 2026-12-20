/// <reference types="node" />
/**
 * お客様に渡す見積書 PDF と、社内用（数量表・要確認つき）の PDF。
 * お客様用には社内向けの注意（要確認・積算ツールの注意書き）を載せない。見積書の欄が重ならない。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { addPolyline, emptyNetwork } from '../model/network';
import { addFloor, emptyBuilding } from '../model/building';
import { defaultEstimate, pipeKey, type EstimateSettings } from '../model/estimate';
import { placeFixture } from '../model/fixtures';
import type { Doc } from '../model/doc';
import { buildReport, DISCLAIMER } from './report';
import { buildPdf, wrapText } from './pdf';
import { buildExcel } from './excel';

const A = { system: 'water' as const, diameter: 20, material: 'VP' };
const font = () => readFileSync('public/fonts/NotoSansJP-JIS.ttf');

function report(s: Partial<EstimateSettings> = {}, name = '那覇の現場') {
  const building = addFloor(emptyBuilding()).b;
  const net = addPolyline(emptyNetwork(), [{ x: 0, y: 0, z: 100 }, { x: 3000, y: 0, z: 100 }, { x: 3000, y: 500, z: 100 }], A).net;
  let doc: Doc = {
    building, network: net, fixtures: {},
    estimate: {
      ...defaultEstimate(), client: '沖縄 太郎', title: '給水管更新工事', issuer: '○○設備\n那覇市泉崎1-1\nTEL 098-000-0000',
      prices: { [pipeKey(A)]: { material: 1000, labor: 500 }, 'fix|toilet': { material: 0, labor: 8000 } }, ...s,
    },
  };
  doc = placeFixture(doc, building.floors[0].id, 'toilet', { x: 1000, y: 1000 }).doc;
  return buildReport(doc, { name, address: '那覇市泉崎', date: new Date(2026, 11, 4) });
}

type Box = { str: string; x0: number; x1: number; y0: number; y1: number };
async function pageTexts(bytes: Uint8Array): Promise<Box[][]> {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, useSystemFonts: false }).promise;
  const pages: Box[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    pages.push(tc.items.flatMap((it) => {
      if (!('str' in it) || !it.str.trim()) return [];
      const [, , , d, e, f] = it.transform as number[];
      return [{ str: it.str, x0: e, x1: e + it.width, y0: f, y1: f + Math.abs(d) }];
    }));
  }
  return pages;
}
const joined = (p: Box[]) => p.map((b) => b.str).join('\n');
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;

describe('見積書 PDF（お客様用・社内用）', () => {
  it('お客様用は見積書だけ。要確認・数量表・積算ツールの注意書きは載せない', async () => {
    const bytes = await buildPdf(report(), font(), 'customer');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    const text = (await pageTexts(bytes)).map(joined).join('\n');
    expect(text).toContain('御 見 積 書');
    expect(text).toContain('トイレ 取付');
    expect(text).not.toContain('要確認');
    expect(text).not.toContain('数量表');
    expect(text).not.toContain(DISCLAIMER.slice(0, 12));
    expect(text).not.toContain('社内用');
  });

  it('社内用は「社内用」の印と、数量表・器具・ます・要確認のページ、注意書きがある', async () => {
    const bytes = await buildPdf(report(), font(), 'internal');
    const pages = await pageTexts(bytes);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(joined(pages[0])).toContain('社内用');
    const rest = pages.slice(1).map(joined).join('\n');
    expect(rest).toContain('数量表');
    expect(rest).toContain('器具・ます');
    expect(rest).toContain('要確認');
    expect(pages.map(joined).join('\n')).toContain(DISCLAIMER.slice(0, 12));
  });

  it('見積番号・有効期限・支払条件・登録番号・印の欄が載る（空なら出さない）', async () => {
    const filled = (await pageTexts(await buildPdf(report({ quoteNo: 'Q-2026-012', validity: '発行日から30日', payment: '完了後 月末締め翌月末払い', regNo: 'T1234567890123', seal: true }), font(), 'customer')))[0];
    const t = joined(filled);
    for (const s of ['見積番号：Q-2026-012', '有効期限：発行日から30日', '支払条件：完了後 月末締め翌月末払い', '登録番号：T1234567890123', '印']) expect(t).toContain(s);
    const empty = joined((await pageTexts(await buildPdf(report(), font(), 'customer')))[0]);
    for (const s of ['見積番号', '有効期限', '支払条件', '登録番号']) expect(empty).not.toContain(s);
  });

  it('長い宛名・工事名・発行者・条件でも、1枚目の文字どうしが重ならない', async () => {
    const long = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
    const r = report({ client: `株式会社${long}`, title: `${long}新築工事`, issuer: `${long}設備工業株式会社\n${long}一丁目\nTEL 098-000-0000 FAX 098-000-0001`, quoteNo: 'Q-2026-0012-03', validity: `発行日から30日（${long}）`, payment: `${long}払い`, regNo: 'T1234567890123', seal: true }, `${long}の現場`);
    const [page] = await pageTexts(await buildPdf(r, font(), 'customer'));
    const hits: string[] = [];
    for (let i = 0; i < page.length; i++) for (let j = i + 1; j < page.length; j++) if (overlaps(page[i], page[j])) hits.push(`${page[i].str} × ${page[j].str}`);
    expect(hits).toEqual([]);
  }, 20000);
});

describe('見積書 PDF（レビューの指摘）', () => {
  const noOverlap = (pages: Box[][]) => {
    const hits: string[] = [];
    pages.forEach((page, k) => {
      for (let i = 0; i < page.length; i++) for (let j = i + 1; j < page.length; j++) if (overlaps(page[i], page[j])) hits.push(`p${k + 1}: ${page[i].str} × ${page[j].str}`);
    });
    return hits;
  };

  it('改行の入った支払条件・長い住所でも重ならず、2行までに折り返して全部の文字を読める', async () => {
    const r = report({ payment: '工事完了後 月末締め翌月末払い\n振込手数料はご負担ください', title: '那覇市泉崎一丁目〇〇ビル新築工事に伴う給水装置および排水設備の新設工事（第2期・南側棟）' });
    const pages = await pageTexts(await buildPdf(r, font(), 'customer'));
    expect(noOverlap(pages)).toEqual([]);
    const t = joined(pages[0]);
    expect(t).toContain('振込手数料はご負担ください');
    expect(t).toContain('第2期・南側棟');
  }, 20000);

  it('wrapText: 幅で折り返し、改行も区切り。行が余れば最後の行を「…」で切る', async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit((await import('@pdf-lib/fontkit')).default);
    const f = await doc.embedFont(font(), { subset: false });
    expect(wrapText(f, 'あいう\nえお', 10, 100, 2)).toEqual(['あいう', 'えお']);
    const long = 'あ'.repeat(30);
    const two = wrapText(f, long, 10, 100, 2, 20);
    expect(two).toHaveLength(2);
    expect(f.widthOfTextAtSize(two[0], 10)).toBeLessThanOrEqual(100);
    expect(f.widthOfTextAtSize(two[1], 10)).toBeLessThanOrEqual(80);
    expect(two[1].endsWith('…')).toBe(true);
    expect(wrapText(f, 'いい\nうう\nええ', 10, 100, 2).at(-1)).toBe('うう…');
  });

  it('行が無い見積でも 1 枚で出せる', async () => {
    const building = addFloor(emptyBuilding()).b;
    const r = buildReport({ building, network: emptyNetwork(), fixtures: {}, estimate: defaultEstimate() }, { name: '空の現場', date: new Date(2026, 11, 4) });
    const bytes = await buildPdf(r, font(), 'customer');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it('行が多くて何枚にもなる見積書でも、どのページも文字が重ならない', async () => {
    const extras = Array.from({ length: 70 }, (_, i) => ({ id: `x${i}`, name: `追加工事 ${i + 1}`, quantity: 1, unit: '式', unitPrice: 1000 + i }));
    const pages = await pageTexts(await buildPdf(report({ extras, issuer: '○○設備\n那覇市\nTEL 098\nFAX 098', quoteNo: 'Q-1', regNo: 'T1234567890123', seal: true, note: '備考1\n備考2\n備考3' }), font(), 'customer'));
    expect(pages.length).toBeGreaterThan(1);
    expect(noOverlap(pages)).toEqual([]);
  }, 30000);
});

describe('見積書 Excel・表', () => {
  it('report に「器具・ます」の表。Excel の見積書シートに見積番号などの欄、器具・ますのシート', async () => {
    const r = report({ quoteNo: 'Q-1', validity: '30日', payment: '現金', regNo: 'T1234567890123' });
    expect(r.equipment.title).toBe('器具・ます');
    expect(r.equipment.rows).toEqual([['トイレ', '', 1, '台', '']]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildExcel(r)).buffer as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toContain('器具・ます');
    const cells: unknown[] = [];
    wb.getWorksheet('見積書')!.eachRow((row) => cells.push(row.getCell(1).value, row.getCell(2).value));
    expect(cells).toEqual(expect.arrayContaining(['見積番号', 'Q-1', '有効期限', '30日', '支払条件', '現金', '登録番号', 'T1234567890123']));
  });
});
