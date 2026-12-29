/**
 * 敷地境界・道路を手で作る・直す（建物 ▸ 敷地）。四角で作る → 辺を道路にして幅員・道路名 → 点を動かす（1 回で元に戻せる）
 * → 点を足す・消す → 消して指でなぞって描き直す → 申請図面の排水平面図に出る
 */
import { expect, test, type Page } from '@playwright/test';
import { createProject, evidence, planToScreen, show, stroke, tap, touchSession, useTool } from './helpers';

const site = (page: Page) => page.evaluate(() => (window as any).__pc.getState().doc.site) as Promise<{ boundary?: { x: number; y: number }[]; roads?: { edge: number; width?: number; name?: string }[] }>;
const mid = (p: { x: number; y: number }[], i: number) => ({ x: (p[i].x + p[(i + 1) % p.length].x) / 2, y: (p[i].y + p[(i + 1) % p.length].y) / 2 });

test('敷地境界を四角で作り、道路の辺・幅員・道路名を入れ、点を動かす・足す・消す・描き直す', async ({ page }) => {
  await page.goto('/');
  await createProject(page, '敷地を描く');
  await show(page, '2D');
  const touch = await touchSession(page);
  await useTool(page, 'site');
  await expect(page.getByTestId('site-panel')).toContainText('敷地境界はまだありません');
  await page.getByTestId('site-rect').click();
  await expect(page.locator('[data-site-vertex]')).toHaveCount(4);
  await expect(page.getByTestId('site-no-road')).toBeVisible();
  let s = await site(page);
  const p0 = s.boundary!;

  // 辺 1 をタップ → 道路に面する・幅員・道路名。
  // 敷地境界ができると、はみ出す画面（スマホ）では描いた後の効果で表示を合わせ直す。合わせ直す前の位置を押すと辺に当たらない
  // ことがある（2026-12-03 の全体実行で iPhone エミュ 1 回）ので、画面上の位置が落ち着いてから押す
  let last = '';
  await expect.poll(async () => { const q = JSON.stringify(await planToScreen(page, mid(p0, 0).x, mid(p0, 0).y)); const same = q === last; last = q; return same; }, { intervals: [100] }).toBe(true);
  await tap(page, await planToScreen(page, mid(p0, 0).x, mid(p0, 0).y), touch);
  await expect(page.getByTestId('sel-bar')).toContainText('敷地境界の辺 1');
  await page.getByTestId('site-edge-road').check();
  await page.getByTestId('site-road-width').fill('5000');
  await page.getByTestId('site-road-width').press('Enter');
  await page.getByTestId('site-road-name').fill('町道292号');
  await page.getByTestId('site-road-name').press('Enter');
  await expect(page.locator('[data-road="0"]')).toContainText('町道292号 道路幅員 5,000');
  await expect(page.getByTestId('sel-bar')).toContainText('道路境界線の辺 1');
  await expect(page.getByTestId('site-no-road')).toHaveCount(0);
  s = await site(page);
  expect(s.roads).toEqual([{ edge: 0, width: 5000, name: '町道292号' }]);

  // 画面に見えている点を内側へ 0.7m ドラッグ → 面積が変わり、戻すで 1 回で元の位置へ
  const area0 = await page.getByTestId('site-area').textContent();
  const box = (await page.getByTestId('plan').boundingBox())!;
  const inView = async (x: number, y: number) => { const q = await planToScreen(page, x, y); return q.x > box.x + 1 && q.x < box.x + box.width - 1 && q.y > box.y + 1 && q.y < box.y + box.height - 1; };
  const cx = (p0[0].x + p0[2].x) / 2, cy = (p0[0].y + p0[2].y) / 2;
  let vi = -1, dx = 0, dy = 0;
  for (let i = 0; i < 4 && vi < 0; i++) {
    const ox = -Math.sign(p0[i].x - cx) * 700, oy = -Math.sign(p0[i].y - cy) * 700;
    if (await inView(p0[i].x, p0[i].y) && await inView(p0[i].x + ox, p0[i].y + oy)) { vi = i; dx = ox; dy = oy; }
  }
  expect(vi).toBeGreaterThanOrEqual(0);
  await stroke(page, [await planToScreen(page, p0[vi].x, p0[vi].y), await planToScreen(page, p0[vi].x + dx, p0[vi].y + dy)], touch);
  await expect(page.getByTestId('site-area')).not.toHaveText(area0!);
  s = await site(page);
  expect(Math.abs(s.boundary![vi].x - (p0[vi].x + dx))).toBeLessThan(150);
  await page.screenshot({ path: evidence('site-01-edit') });
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('site-area')).toHaveText(area0!);

  // 辺 1 に点を足す → 道路は分かれた 2 本の辺に付く。足した点を消すと 1 本に戻る
  await tap(page, await planToScreen(page, mid(p0, 0).x, mid(p0, 0).y), touch);
  await page.getByTestId('site-edge-split').click();
  await expect(page.locator('[data-site-vertex]')).toHaveCount(5);
  await expect(page.locator('[data-road-edge="1"]')).toHaveCount(2);
  await page.getByTestId('site-vertex-del').click();
  await expect(page.locator('[data-site-vertex]')).toHaveCount(4);
  await expect(page.locator('[data-road-edge="1"]')).toHaveCount(1);

  // 道路名を打ちかけのまま（Enter を押さずに）別の辺をタップしても、打った辺に入る
  await tap(page, await planToScreen(page, mid(p0, 0).x, mid(p0, 0).y), touch);
  await page.getByTestId('site-road-name').fill('県道5号');
  await tap(page, await planToScreen(page, mid(p0, 2).x, mid(p0, 2).y), touch);
  await expect(page.getByTestId('sel-bar')).toContainText('敷地境界の辺 3');
  await expect.poll(async () => (await site(page)).roads).toEqual([{ edge: 0, width: 5000, name: '県道5号' }]);

  // 消して、指で 1 周なぞって描き直す
  await page.getByTestId('site-clear').click();
  await expect(page.locator('[data-site-vertex]')).toHaveCount(0);
  // 平面図の見えている範囲の内側を 1 周
  const pts = [[0.08, 0.1], [0.92, 0.1], [0.92, 0.85], [0.08, 0.85], [0.08, 0.1]].map(([fx, fy]) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy }));
  await stroke(page, pts, touch);
  await expect(page.locator('[data-site-vertex]')).toHaveCount(4);
  await page.screenshot({ path: evidence('site-02-redraw') });
});

test('敷地の「北の向き」を選ぶと工事データに入り、角度でも直せる（申請の平面図の方位記号）', async ({ page }) => {
  await page.goto('/');
  await createProject(page, '北の向き');
  await show(page, '2D');
  await useTool(page, 'site');
  await expect(page.getByTestId('site-north-none')).toBeVisible();
  await page.getByTestId('site-north').selectOption('90');
  await expect.poll(async () => (await page.evaluate(() => (window as any).__pc.getState().doc.site?.north))).toBe(90);
  await expect(page.getByTestId('site-north-none')).toHaveCount(0);
  await page.getByTestId('site-north-deg').fill('15');
  await page.getByTestId('site-north-deg').press('Enter');
  await expect.poll(async () => (await page.evaluate(() => (window as any).__pc.getState().doc.site?.north))).toBe(15);
  await page.getByTestId('site-north-field').scrollIntoViewIfNeeded();
  await page.screenshot({ path: evidence('site-north-01') });
});

test('敷地と道路を入れると、給水平面図に取出し（配水管・サドル分水栓・引込）が出る', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  // 境界（配管のまわり）と幅員つきの道路を入れる（手で描く操作は上のテストで確認済み。ここは店の早道で）
  await page.evaluate(() => {
    const s = (window as any).__pc.getState();
    const ps = Object.values(s.doc.network.nodes).map((n: any) => n.pos) as { x: number; y: number }[];
    const x0 = Math.min(...ps.map((p) => p.x)) - 1500, x1 = Math.max(...ps.map((p) => p.x)) + 1500;
    const y0 = Math.min(...ps.map((p) => p.y)) - 1500, y1 = Math.max(...ps.map((p) => p.y)) + 1500;
    s.setSiteBoundary([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
    s.setSiteRoad(0, { width: 5000 });
  });
  await show(page, '2D');
  await useTool(page, 'site');
  await expect(page.getByTestId('intake-section')).toContainText('取出し（分水栓）');
  await expect(page.getByTestId('intake-main-material')).toBeVisible();
  // 申請図面 → 給水平面図に 配水管・サドル分水栓・引込・凡例の配水管
  await page.getByTestId('open-shinsei').click();
  await page.getByTestId('shinsei-kind-wplan').click();
  const preview = page.getByTestId('shinsei-preview');
  await expect(preview).toContainText('サドル分水栓');
  await expect(preview).toContainText('配水管');
  await expect(preview).toContainText('HIVPφ75');
  // 見本の家は 2 階に給水があるので、他の階への立て管の旗（凡例の行）
  await expect(preview).toContainText('他の階への立て管');
  await page.screenshot({ path: evidence('site-intake-01-wplan') });
  // 給水立面図（アイソメ様式の自治体=うるま市）にも取出しとメーター注記枠
  await page.getByTestId('shinsei-profile').selectOption('uruma');
  await page.getByTestId('shinsei-kind-riser').click();
  await expect(preview).toContainText('サドル分水栓');
  await expect(preview).toContainText('市配水管');
  await expect(preview).toContainText('G型伸縮止水栓20mm');
  // 見本の家は 2 階に給水があるので、床貫通の黒い楕円と凡例の「床貫通」
  await expect(preview).toContainText('床貫通');
  await page.screenshot({ path: evidence('site-intake-02-riser') });
  // うるま市には器具英字が無い。糸満市の様式では器具英字（A〜・W・X・Z）と凡例の下の説明が出る
  await expect(preview).not.toContainText('W:量水器');
  await page.getByTestId('shinsei-profile').selectOption('itoman');
  await page.getByTestId('shinsei-kind-riser').click();
  await expect(preview).toContainText('※A,B,C…:器具 W:量水器');
  await expect(preview).toContainText('Z:分水栓'); // 見本の家にはヘッダーが無いので X の説明は出ない
  await page.screenshot({ path: evidence('site-intake-03-letters') });
  // 分水栓の位置出し: うるま市は境界からの寸法（幅員 5000 → 境界から分水栓まで 1,250）
  await page.getByTestId('shinsei-profile').selectOption('uruma');
  await page.getByTestId('shinsei-kind-wplan').click();
  await expect(preview).toContainText('1,250');
  await page.screenshot({ path: evidence('site-intake-04-taplocate') });
  // 糸満市は汚水枡からの三斜（見本の家には汚水枡があるので m 付きの距離が出る）
  await page.getByTestId('shinsei-profile').selectOption('itoman');
  await page.getByTestId('shinsei-kind-wplan').click();
  await expect(preview).toContainText(/\d\.\d+m/);
  await page.screenshot({ path: evidence('site-intake-05-taplocate-tri') });
});

test('給水平面図は 2 階を 1 階の下に並べ、壁・器具の形も描く（建物の中を空白にも切り替えられる）。道路の種類を入れられる', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await page.evaluate(() => {
    const s = (window as any).__pc.getState();
    const ps = Object.values(s.doc.network.nodes).map((n: any) => n.pos) as { x: number; y: number }[];
    const x0 = Math.min(...ps.map((p) => p.x)) - 1500, x1 = Math.max(...ps.map((p) => p.x)) + 1500;
    const y0 = Math.min(...ps.map((p) => p.y)) - 1500, y1 = Math.max(...ps.map((p) => p.y)) + 1500;
    s.setSiteBoundary([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
    s.setSiteRoad(0, { width: 6000, name: '区8-1号線' });
  });
  await show(page, '2D');
  await useTool(page, 'site');
  // 道路の辺を選んで「道路の種類」を入れる（辺のタップは上のテストで確認済み）
  await page.evaluate(() => (window as any).__pc.getState().select({ kind: 'siteEdge', id: '0' }));
  const kind = page.getByTestId('site-road-kind');
  await kind.fill('法42条1項1号');
  await kind.press('Enter');
  await expect.poll(async () => page.evaluate(() => (window as any).__pc.getState().doc.site?.roads?.[0]?.kind)).toBe('法42条1項1号');
  await page.getByTestId('open-shinsei').click();
  await page.getByTestId('shinsei-kind-wplan').click();
  const preview = page.getByTestId('shinsei-preview');
  await expect(preview).toContainText('法42条1項1号道路');
  await expect(preview).toContainText('区8-1号線');
  // 階の並び: 自動（2 階は 1 階の下）→ 左右 → 上下
  const floorName = async (name: string) => (await preview.locator('text', { hasText: new RegExp(`^${name}$`) }).evaluateAll((ts) => ts.map((t) => ({ x: Number(t.getAttribute('x')), y: Number(t.getAttribute('y')), size: Number(t.getAttribute('font-size')) })))).sort((a, b) => b.size - a.size)[0];
  const layout = async () => { const [a, b] = [await floorName('1階'), await floorName('2階')]; return b.y - a.y > 20 ? '上下' : a.x - b.x > 20 ? '左右' : '?'; };
  await expect(page.getByTestId('plan-floors-auto')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('plan-floors-row').click();
  await expect.poll(layout).toBe('左右');
  await page.screenshot({ path: evidence('site-wplan-row') });
  await page.getByTestId('plan-floors-column').click();
  await expect.poll(layout).toBe('上下');
  await page.screenshot({ path: evidence('site-wplan-column') });
  const insideSel = page.getByTestId('wplan-inside');
  // 既定は受理図どおり建物の中の壁・器具の形も描く。「空白」で外壁と器具の名前だけ（図面の線は、図面を取り込んだ工事だけ選べる）
  await expect(insideSel).toHaveValue('walls');
  await expect(insideSel.locator('option')).toHaveText(['壁と器具だけ', '空白']);
  const fixtureShapes = () => preview.locator('polyline[stroke="#6b7280"]').count();
  await expect.poll(fixtureShapes).toBeGreaterThan(1);
  const walls = await fixtureShapes();
  await insideSel.selectOption('blank');
  await expect.poll(fixtureShapes).toBeLessThan(walls);
  await expect.poll(fixtureShapes).toBeLessThanOrEqual(1); // 空白では量水器だけ
  await expect.poll(async () => page.evaluate(() => (window as any).__pc.getState().doc.site?.waterPlanInside)).toBe('blank');
  await page.screenshot({ path: evidence('site-wplan-blank') });
});

test('器具に「図面の名前」（建築図の呼び方）を付けると、給水平面図にその名前で書く', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  const id = await page.evaluate(() => {
    const s = (window as any).__pc.getState();
    const f = Object.values(s.doc.fixtures).find((x: any) => x.type === 'kitchen') as { id: string };
    s.select({ kind: 'fixture', id: f.id });
    return f.id;
  });
  const label = page.getByTestId('fixture-label');
  await expect(label).toHaveAttribute('placeholder', '流し台');
  await label.fill('キッチン流し');
  await label.press('Enter');
  await expect.poll(async () => page.evaluate((i) => (window as any).__pc.getState().doc.fixtures[i].params?.label, id)).toBe('キッチン流し');
  await page.getByTestId('open-shinsei').click();
  await page.getByTestId('shinsei-kind-wplan').click();
  await expect(page.getByTestId('shinsei-preview')).toContainText('キッチン流し');
});
