/**
 * 申請図面（排水縦断図・給水立面図）。サンプル工事（汚水マス→公共汚水マス・設計GL −450）から図面を作り、PDF を保存する。
 * 勾配の入力・固定、自治体プロファイルの複製、旧データ（site・マスなし）の後方互換も確認する。
 */
import { expect, test, type Page } from '@playwright/test';
import { evidence, freshApp, isMobile } from './helpers';

const doc = (page: Page) => page.evaluate(() => (window as any).__pc.getState().doc);

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('project-name')).toHaveText('サンプル工事（練習用）');
}

test.describe('申請図面', () => {
  test.beforeEach(async ({ page }) => freshApp(page));

  test('サンプル工事 → 縦断図（公共マスが先頭・警告なし）→ PDF、立面図 → PDF、設計GL 未入力で「仮」', async ({ page }) => {
    await openSample(page);
    await page.getByTestId('open-shinsei').click();
    await expect(page.getByTestId('shinsei-screen')).toBeVisible();
    const outlet = page.getByTestId('shinsei-outlet');
    await expect(outlet.locator('option').first()).toContainText('公共汚水マス');
    const preview = page.getByTestId('shinsei-preview');
    await expect(preview.locator('svg')).toHaveCount(1);
    await expect(preview).toContainText('排水設備 縦断図');
    await expect(preview).toContainText('1/100');
    await expect(page.getByTestId('shinsei-warnings')).toHaveCount(0);
    await expect(page.getByTestId('shinsei-error')).toHaveCount(0);
    await page.screenshot({ path: evidence('shinsei-01-profile') });
    if (!isMobile()) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('shinsei-pdf').click()]);
      expect(dl.suggestedFilename()).toMatch(/縦断図.*\.pdf$/);
      const [svg] = await Promise.all([page.waitForEvent('download'), page.getByTestId('shinsei-svg').click()]);
      expect(svg.suggestedFilename()).toMatch(/縦断図.*\.svg$/);
    }

    // 立面図
    await page.getByTestId('shinsei-kind-riser').click();
    await expect(page.getByTestId('shinsei-root').locator('option').first()).toContainText('水道メーター');
    await expect(preview).toContainText('給水装置 立面図');
    await expect(preview).toContainText('φ20');
    await page.screenshot({ path: evidence('shinsei-02-riser') });
    if (!isMobile()) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('shinsei-pdf').click()]);
      expect(dl.suggestedFilename()).toMatch(/立面図.*\.pdf$/);
    }

    // 設計GL を未入力に戻す → 仮
    await page.getByTestId('shinsei-kind-profile').click();
    await page.getByTestId('shinsei-gl-clear').click();
    await expect(page.getByTestId('shinsei-gl-tentative')).toBeVisible();
    await expect(preview).toContainText('（仮）');
    await expect(page.getByTestId('shinsei-warnings')).toContainText('設計GL');
    await page.screenshot({ path: evidence('shinsei-03-tentative') });
    // 入れ直す
    await page.getByTestId('shinsei-gl').fill('-450');
    await page.getByTestId('shinsei-gl').press('Enter');
    await expect(page.getByTestId('shinsei-gl-tentative')).toHaveCount(0);
    await page.getByTestId('close-shinsei').click();
    await expect(page.getByTestId('editor')).toBeVisible();
  });

  test('排水区間の設計勾配を 1/50 に → 表示が 1/50 で固定、マスのパネルに管底高・深さ', async ({ page }) => {
    await openSample(page);
    const d = await doc(page);
    const pub = Object.values(d.fixtures as Record<string, any>).find((f) => f.type === 'publicSewage')!;
    const port = Object.values(d.network.nodes as Record<string, any>).find((n) => n.fixtureId === pub.id)!;
    const seg = Object.values(d.network.segments as Record<string, any>).find((s) => s.a === port.id || s.b === port.id)!;
    // 区間を選ぶ（ストア経由。画面の選択は他のテストで確認済み）
    await page.evaluate((id) => (window as any).__pc.getState().select({ kind: 'segment', id }), seg.id);
    await expect(page.getByTestId('seg-slope')).toContainText('1/100');
    await page.getByTestId('seg-slope-input').fill('50');
    await page.getByTestId('seg-slope-input').press('Enter');
    await expect(page.getByTestId('seg-slope')).toContainText('1/50');
    await expect(page.getByTestId('seg-slope')).toContainText('📌');
    await expect(page.getByTestId('seg-slope-lock')).toBeChecked();
    // 公共マスの管底高は固定なので、上流（汚水マス側）の端が上がる
    const d2 = await doc(page);
    const up = d2.network.nodes[seg.a === port.id ? seg.b : seg.a];
    expect(up.pos.z).toBeCloseTo(-1060 + 6000 / 50, 0);
    await page.screenshot({ path: evidence('shinsei-04-slope') });

    // マスを選ぶ → 管底高・深さ
    await page.evaluate((id) => (window as any).__pc.getState().select({ kind: 'fixture', id }), pub.id);
    await expect(page.getByTestId('manhole-params')).toBeVisible();
    await expect(page.getByTestId('manhole-depth')).toContainText('深さ 610mm');
    await page.getByTestId('manhole-invert').fill('-1100');
    await page.getByTestId('manhole-invert').press('Enter');
    await expect(page.getByTestId('manhole-depth')).toContainText('深さ 650mm');
    // 落差桝: 落差 50 → 接続口ノードに dropIn、縦断図の桝名が H600-650（流入側-流出側）に
    await page.getByTestId('manhole-drop').fill('50');
    await page.getByTestId('manhole-drop').press('Enter');
    await expect(page.getByTestId('manhole-drop-note')).toContainText('H600-650');
    const d3 = await doc(page);
    expect(d3.network.nodes[port.id].dropIn).toBe(50);
    await page.screenshot({ path: evidence('shinsei-05-manhole') });
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-profile').selectOption('okinawa-city');
    await expect(page.getByTestId('shinsei-preview')).toContainText('H600-650');
    await page.screenshot({ path: evidence('shinsei-12-drop-manhole') });
    await page.getByTestId('close-shinsei').click();
  });

  test('自治体プロファイルを複製 → 一覧 2 件 → 現場の選択肢に出る', async ({ page }) => {
    await openSample(page);
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-manage-profiles').click();
    await expect(page.getByTestId('profile-row-standard')).toBeVisible();
    await page.getByTestId('profile-dup-standard').click();
    await expect(page.getByTestId('profile-form')).toBeVisible();
    await page.getByTestId('pf-name').fill('那覇市（仮）');
    await page.getByTestId('pf-unverified').fill('土被りの最小値');
    await page.getByTestId('pf-save').click();
    // 同梱 10 件（standard＋南部 9 自治体）＋複製 1 件
    await expect(page.locator('[data-testid^="profile-row-"]')).toHaveCount(11);
    await page.screenshot({ path: evidence('shinsei-06-profiles') });
    await page.getByTestId('profile-close').click();
    const sel = page.getByTestId('shinsei-profile');
    await expect(sel.locator('option')).toHaveCount(11);
    await sel.selectOption({ label: '那覇市（仮）（要確認あり）' });
    await expect(page.getByTestId('shinsei-preview')).toContainText('要確認: 土被りの最小値');
    // 保存されたプロファイルと現場の選択は再読み込み後も残る
    await page.getByTestId('close-shinsei').click();
    await expect(page.getByTestId('save-state')).toHaveText('保存済み');
    await page.reload();
    await expect(page.getByTestId('home')).toBeVisible();
    await page.getByTestId('project-item').first().locator('.pmain').click();
    await expect(page.getByTestId('editor')).toBeVisible();
    await page.getByTestId('open-shinsei').click();
    await expect(page.getByTestId('shinsei-profile').locator('option')).toHaveCount(11);
    await expect(page.getByTestId('shinsei-profile')).toHaveValue(/^mp_/);
    // 同梱の自治体プロファイルを選ぶと「要確認」が図面に出る
    await page.getByTestId('shinsei-profile').selectOption('itoman');
    await expect(page.getByTestId('shinsei-preview')).toContainText('要確認');
    await expect(page.getByTestId('shinsei-preview')).toContainText('糸満市');
    await page.screenshot({ path: evidence('shinsei-08-itoman') });
    // 沖縄市: 公共桝の管底 ±0、桝の名前を図の上に、排水のアイソメ図、給水はアイソメ図
    await page.getByTestId('shinsei-profile').selectOption('okinawa-city');
    await expect(page.getByTestId('shinsei-preview')).toContainText('公共桝の管底を ±0');
    await expect(page.getByTestId('shinsei-preview')).toContainText('NO.1汚水マス');
    await expect(page.getByTestId('shinsei-preview')).toContainText('新設公共汚水マス');
    await expect(page.getByTestId('shinsei-preview')).toContainText('受付番号');
    await expect(page.getByTestId('shinsei-preview')).toContainText('立面図（展開図）');
    await page.screenshot({ path: evidence('shinsei-09-okinawa-profile'), fullPage: false });
    await page.getByTestId('shinsei-kind-riser').click();
    await expect(page.getByTestId('shinsei-preview')).toContainText('NO SCALE');
    await expect(page.getByTestId('shinsei-preview')).toContainText('HI');
    await page.screenshot({ path: evidence('shinsei-10-okinawa-iso') });
    // 申請書タブ: 工事店の情報を保存 → 申請情報を入力 → 給水申請書 (Excel)・下水道申請書 (PDF)・製品一覧表 (PDF) をダウンロード
    await page.getByTestId('shinsei-kind-forms').click();
    await expect(page.getByTestId('shinsei-forms')).toBeVisible();
    await page.getByTestId('forms-contractor-toggle').click();
    await page.getByTestId('contractor-name').fill('テスト設備');
    await page.getByTestId('contractor-licenseNo').fill('123');
    await page.getByTestId('contractor-chiefEngineer').fill('主任 花子');
    await page.getByTestId('contractor-save').click();
    await expect(page.getByTestId('forms-msg')).toContainText('保存しました');
    await page.getByTestId('forms-contractor-toggle').click();
    // 空のままだと空欄で印刷される欄に「⚠ 未入力」の印。入れると消える
    await expect(page.getByTestId('blank-applicantName')).toContainText('未入力');
    await expect(page.getByTestId('forms-blank-count')).toBeVisible();
    await page.getByTestId('blank-applicantName').scrollIntoViewIfNeeded();
    await page.screenshot({ path: evidence('shinsei-11a-forms-blank') });
    await page.getByTestId('app-applicantName').fill('水道 太郎');
    await expect(page.getByTestId('blank-applicantName')).toHaveCount(0);
    await page.getByTestId('app-applicantAddress').fill('沖縄市仲宗根町26-1');
    await expect(page.getByTestId('app-diameter')).toHaveValue('20');
    await page.screenshot({ path: evidence('shinsei-11-forms') });
    const [xlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('forms-water').click()]);
    expect(xlsx.suggestedFilename()).toContain('給水装置申込及び工事申請書.xlsx');
    // 図の欄に画像（給水の立面図の PNG）が入っている
    const xlsxPath = await xlsx.path();
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(xlsxPath!);
    expect(wb.getWorksheet('申請書（表）')!.getImages().length).toBe(1);
    expect(wb.getWorksheet('申請書（裏）')!.getImages().length).toBeGreaterThanOrEqual(1);
    if (test.info().project.name === 'pc-chrome') await xlsx.saveAs('test-evidence/pc-chrome-shinsei-11-water-application.xlsx');
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('forms-sewer').click()]);
    expect(pdf.suggestedFilename()).toContain('下水道排水設備計画確認申請書.pdf');
    const [list] = await Promise.all([page.waitForEvent('download'), page.getByTestId('forms-products').click()]);
    expect(list.suggestedFilename()).toContain('給水装置使用製品一覧表.pdf');
    // 入力は現場に保存される
    await page.getByTestId('close-shinsei').click();
    await expect(page.getByTestId('save-state')).toHaveText('保存済み');
    await page.reload();
    await page.getByTestId('project-item').first().locator('.pmain').click();
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-kind-forms').click();
    await expect(page.getByTestId('app-applicantName')).toHaveValue('水道 太郎');
  });

  test('新しい工事の住所の市町村から、申請書類と決まりの自治体を選ぶ。無ければ標準と知らせる', async ({ page }) => {
    const create = async (name: string, address: string) => {
      await page.getByTestId('new-project').click();
      await page.getByTestId('np-name').fill(name);
      await page.getByTestId('np-address').fill(address);
      await page.getByTestId('np-create').click();
      await expect(page.getByTestId('editor')).toBeVisible();
    };
    await create('住所テスト', '沖縄県豊見城市字高安 123');
    await expect(page.locator('.toast.notice')).toContainText('住所（豊見城市）から、申請書類と決まり');
    expect(await page.evaluate(() => (window as any).__pc.getState().doc.site?.municipalityProfileId)).toBe('tomigusuku');
    await page.getByTestId('back-home').click();
    await create('住所テスト2', '千葉県市原市五井');
    await expect(page.locator('.toast.notice')).toContainText('市原市の申請の決まりはまだ入っていないので、標準');
    expect(await page.evaluate(() => (window as any).__pc.getState().doc.site?.municipalityProfileId)).toBeUndefined();
  });

  test('後方互換: site・マスの無い旧データを読み込んでも申請図面が開ける', async ({ page }) => {
    const old = {
      schemaVersion: 5, id: 'old1', name: '旧データ', createdAt: 1, updatedAt: 2,
      building: { floors: [{ id: 'f1', name: '1階', elevation: 0, height: 2900, slabThickness: 200 }], corners: {}, walls: {}, openings: {}, rooms: {} },
      network: {
        nodes: { a: { id: 'a', kind: 'end', pos: { x: 0, y: 0, z: -400 } }, b: { id: 'b', kind: 'end', pos: { x: 5000, y: 0, z: -450 } } },
        segments: { s: { id: 's', a: 'a', b: 'b', system: 'sewage', diameter: 100, slope: 0.01 } },
      },
      fixtures: {},
      estimate: { extraRate: 0.05, taxRate: 0.1, overhead: { mode: 'rate', value: 0.1 }, prices: {}, extras: [] },
      underlays: {},
    };
    await page.getByTestId('import-file').setInputFiles({ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
    await expect(page.getByText('「旧データ」を読み込みました')).toBeVisible();
    await page.getByTestId('project-item').first().locator('.pmain').click();
    await expect(page.getByTestId('editor')).toBeVisible();
    await page.getByTestId('open-shinsei').click();
    await expect(page.getByTestId('shinsei-screen')).toBeVisible();
    // マスが無いので排水の端点が候補、GL は仮
    await expect(page.getByTestId('shinsei-outlet').locator('option').first()).toContainText('排水の端点');
    await expect(page.getByTestId('shinsei-gl-tentative')).toBeVisible();
    await expect(page.getByTestId('shinsei-preview')).toContainText('（仮）');
    await expect(page.getByTestId('shinsei-error')).toHaveCount(0);
    await page.screenshot({ path: evidence('shinsei-07-old-data') });
  });
});

test.describe('申請図面: まとめてPDF', () => {
  test.beforeEach(async ({ page }) => freshApp(page));

  test('サンプル工事: 一覧で作れる図面が分かり、1 押しで「申請図面一式」の PDF', async ({ page }) => {
    await openSample(page);
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-bundle').click();
    const dlg = page.getByTestId('shinsei-bundle-dialog');
    await expect(dlg).toBeVisible();
    await expect(page.getByTestId('shinsei-bundle-row-profile').getByRole('checkbox')).toBeChecked();
    await expect(page.getByTestId('shinsei-bundle-row-riser').getByRole('checkbox')).toBeChecked();
    await expect(page.getByTestId('shinsei-bundle-row-mitori')).toContainText('作れません');
    await page.screenshot({ path: evidence('shinsei-bundle-01-dialog') });
    const btn = page.getByTestId('shinsei-bundle-pdf');
    await expect(btn).toBeEnabled();
    if (!isMobile()) {
      const [dl] = await Promise.all([page.waitForEvent('download'), btn.click()]);
      expect(dl.suggestedFilename()).toMatch(/申請図面一式.*\.pdf$/);
      await expect(dlg).toHaveCount(0);
      await expect(page.getByTestId('shinsei-info')).toContainText('1 つの PDF');
    }
    // 既存の個別出力はそのまま
    await expect(page.getByTestId('shinsei-pdf')).toBeVisible();
  });
});

test.describe('申請図面: 提出書類一式', () => {
  test.beforeEach(async ({ page }) => freshApp(page));

  test('南風原町のサンプル工事: 状態つきの一覧から、まとめて ZIP で保存できる', async ({ page }) => {
    await openSample(page);
    await page.evaluate(() => (window as any).__pc.getState().updateSite({ municipalityProfileId: 'haebaru' }));
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-docs').click();
    const dlg = page.getByTestId('doc-center');
    await expect(dlg).toBeVisible();
    for (const id of ['nanbu', 'nanbuProducts', 'haebaruSewer', 'road', 'drawings']) await expect(page.getByTestId(`doc-row-${id}`)).toBeVisible();
    await expect(page.getByTestId('doc-row-nanbu')).toContainText('確認が必要');
    await expect(page.getByTestId('doc-row-drawings')).toContainText('見取図');
    // 確認の質問: おすすめが選ばれていて、1 押しで決まる
    await expect(page.getByTestId('doc-questions')).toBeVisible();
    await expect(page.getByTestId('doc-q-value-workKind')).toHaveText('新設');
    await page.screenshot({ path: evidence('doc-center-00-questions') });
    // 道路を掘るかどうかは選んでもらう（おすすめ無し）
    await page.getByTestId('doc-q-road.water').getByRole('radio', { name: /^する/ }).check();
    await page.getByTestId('doc-q-road.sewer').getByRole('radio', { name: /^しない/ }).check();
    await page.getByTestId('doc-q-save').click();
    await expect(page.getByTestId('doc-q-done')).toBeVisible();
    await expect(page.getByTestId('doc-row-nanbu')).not.toContainText('確認の質問が');
    expect(await page.evaluate(() => (window as any).__pc.getState().doc.site.application['road.water'])).toBe('する');
    // 様式ごとの必須の欄: 工事予定期間が空なら、下水道の申請書にだけ「空欄のまま印刷されます」と出す
    await expect(page.getByTestId('doc-row-haebaruSewer')).toContainText('工事予定期間');
    await expect(page.getByTestId('doc-row-haebaruSewer')).toContainText('空欄のまま印刷されます');
    await expect(page.getByTestId('doc-row-nanbu')).not.toContainText('工事予定期間');
    await page.getByTestId('doc-row-haebaruSewer').scrollIntoViewIfNeeded();
    await page.screenshot({ path: evidence('doc-center-06-required') });
    const zip = page.getByTestId('doc-zip');
    await expect(zip).toBeEnabled();
    await zip.scrollIntoViewIfNeeded();
    await expect(zip).toBeInViewport();
    await page.screenshot({ path: evidence('doc-center-01-list') });
    if (!isMobile()) {
      const [dl] = await Promise.all([page.waitForEvent('download'), zip.click()]);
      expect(dl.suggestedFilename()).toMatch(/提出書類一式_\d{8}\.zip$/);
      const JSZip = (await import('jszip')).default;
      const z = await JSZip.loadAsync(await (await import('node:fs/promises')).readFile(await dl.path()));
      const names = Object.keys(z.files);
      expect(names).toHaveLength(5);
      for (const part of ['給水申請書類一式', '給水装置使用製品一覧表', '排水設備計画確認申請書', '道路の申請書類', '申請図面一式']) expect(names.some((n) => n.includes(part)), part).toBe(true);
      for (const n of names) expect(new TextDecoder().decode((await z.file(n)!.async('uint8array')).slice(0, 5)), n).toBe('%PDF-');
      await expect(page.getByTestId('doc-notes')).toContainText('5 種類の書類を 1 つの ZIP');
      await expect(page.getByTestId('doc-done-nanbu')).toBeVisible();
      await page.screenshot({ path: evidence('doc-center-02-done') });
    }
  });

  test('排水の注意の一覧: 勾配が足りない配管を「図面で見る」で選んで図面へ戻れる', async ({ page }) => {
    await openSample(page);
    // 汚水の配管 1 本の勾配を緩く固定して、勾配不足を作る
    const segId = await page.evaluate(() => {
      const st = (window as any).__pc.getState();
      const seg = Object.values(st.doc.network.segments as Record<string, any>).find((s) => { const a = st.doc.network.nodes[s.a].pos, b = st.doc.network.nodes[s.b].pos; return s.system === 'sewage' && Math.hypot(a.x - b.x, a.y - b.y) > 500; });
      st.setSegmentSlope(seg.id, 500);
      return seg.id as string;
    });
    expect(await page.evaluate((id) => (window as any).__pc.getState().drainIssues.some((i: any) => i.level !== 'info' && i.target.id === id), segId)).toBe(true);
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-docs').click();
    const list = page.getByTestId('doc-drain-issues');
    await expect(list).toBeVisible();
    await list.scrollIntoViewIfNeeded();
    await page.screenshot({ path: evidence('doc-center-03-drain-issues') });
    // 勾配を 1/500（0.2/100）にした配管の行
    const row = list.getByTestId('doc-drain-row').filter({ hasText: '勾配 0.2/100' });
    await expect(row).toHaveCount(1);
    await row.getByTestId('doc-drain-go').click();
    await expect(page.getByTestId('doc-center')).toHaveCount(0);
    await expect(page.getByTestId('close-shinsei')).toHaveCount(0);
    const sel = await page.evaluate(() => (window as any).__pc.getState().selection);
    expect(sel).toEqual({ kind: 'segment', id: segId });
    await page.screenshot({ path: evidence('doc-center-04-drain-located') });
  });
  test('「図面で見る」: 3D だけの表示からでも平面図に戻り、その配管を画面のまん中へ寄せる', async ({ page }) => {
    await openSample(page);
    const segId = await page.evaluate(() => {
      const st = (window as any).__pc.getState();
      const seg = Object.values(st.doc.network.segments as Record<string, any>).find((s) => { const a = st.doc.network.nodes[s.a].pos, b = st.doc.network.nodes[s.b].pos; return s.system === 'sewage' && Math.hypot(a.x - b.x, a.y - b.y) > 500; });
      st.setSegmentSlope(seg.id, 500);
      return seg.id as string;
    });
    await page.locator('.seg-btns').getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.getByTestId('plan')).toHaveCount(0);
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-docs').click();
    const row = page.getByTestId('doc-drain-issues').getByTestId('doc-drain-row').filter({ hasText: '勾配 0.2/100' });
    await row.getByTestId('doc-drain-go').click();
    const plan = page.getByTestId('plan');
    await expect(plan).toBeVisible();
    // 選んだ配管の中ほどが図面のまん中の近く（±40px）にある
    await expect.poll(async () => {
      const box = await plan.boundingBox();
      const seg = await page.locator(`[data-seg="${segId}"] line`).last().boundingBox();
      if (!box || !seg) return 9999;
      return Math.max(Math.abs(seg.x + seg.width / 2 - (box.x + box.width / 2)), Math.abs(seg.y + seg.height / 2 - (box.y + box.height / 2)));
    }).toBeLessThan(40);
    expect(await page.evaluate(() => (window as any).__pc.getState().selection)).toEqual({ kind: 'segment', id: segId });
    await page.screenshot({ path: evidence('doc-center-06-locate-zoom') });
  });
  test('質問に答えた後に図面が変わったら聞き直す: 公共ますが無いときの答えのまま公共ますを置いた工事', async ({ page }) => {
    await openSample(page);
    // サンプルには公共汚水ますがある。「公共ますが無かったときに ます設置 と答えた」工事にする
    await page.evaluate(() => (window as any).__pc.getState().updateSite({ municipalityProfileId: 'haebaru', application: { sewerConnection: 'ます設置(新規)' }, confirmBasis: { sewerConnection: 'ます設置(新規)' } }));
    await page.getByTestId('open-shinsei').click();
    await page.getByTestId('shinsei-docs').click();
    const changed = page.getByTestId('doc-q-changed-sewerConnection');
    await expect(changed).toBeVisible();
    await expect(changed).toContainText('図面が変わりました');
    await expect(page.getByTestId('doc-q-sewerConnection').getByRole('radio', { name: /^公共ます/ })).toBeChecked();
    await changed.scrollIntoViewIfNeeded();
    await page.screenshot({ path: evidence('doc-center-05-requestion') });
    await page.getByTestId('doc-q-save').click();
    expect(await page.evaluate(() => (window as any).__pc.getState().doc.site.application.sewerConnection)).toBe('公共ます');
    await expect(changed).toHaveCount(0);
  });
});

test.describe('手順ガイド: 申請の書類までの手順', () => {
  test.beforeEach(async ({ page }) => freshApp(page));

  test('サンプル工事: 申請の手順に切り替え →「自動でつなぐ」→「書類を出す」で提出書類一式が開く', async ({ page }) => {
    await openSample(page);
    await page.evaluate(() => (window as any).__pc.getState().updateSite({ municipalityProfileId: 'haebaru' }));
    await page.getByTestId('guide-toggle').click();
    await page.getByTestId('guide-mode-shinsei').click();
    const cur = page.getByTestId('guide-current');
    await expect(cur).toContainText('申請');
    await expect(cur).toHaveAttribute('data-step', 'sConnect'); // サンプルには、つながっていない器具がある
    await expect(cur).toContainText('つながっていない口が');
    await page.screenshot({ path: evidence('guide-shinsei-01-connect') });
    const before = Object.keys((await doc(page)).network.segments).length;
    await page.getByTestId('guide-do').click();
    await expect.poll(async () => Object.keys((await doc(page)).network.segments).length).toBeGreaterThan(before);
    // つないだ後は「確認の質問」へ（南風原町の質問が残っている）
    await expect(cur).toHaveAttribute('data-step', 'sQuestions');
    await page.screenshot({ path: evidence('guide-shinsei-02-questions') });
    await page.getByTestId('guide-do').click();
    await expect(page.getByTestId('doc-center')).toBeVisible();
    await expect(page.getByTestId('doc-questions')).toBeVisible();
    await page.screenshot({ path: evidence('guide-shinsei-03-doc-center') });
    // 閉じても選んだ手順は残る（この端末に覚えておく）
    await page.getByTestId('doc-center').getByRole('button', { name: '閉じる' }).click();
    await page.getByTestId('close-shinsei').click();
    await expect(page.getByTestId('guide-current')).toContainText('申請');
    expect(await page.evaluate(() => localStorage.getItem('pipecraft3d.guideMode'))).toBe('shinsei');
  });
  test('自動でつないでも残った口: 「残りの口へ」でその器具を図面で見せ、「つながず次へ」で質問へ進む', async ({ page }) => {
    await openSample(page);
    await page.evaluate(() => (window as any).__pc.getState().updateSite({ municipalityProfileId: 'haebaru' }));
    await page.getByTestId('guide-toggle').click();
    await page.getByTestId('guide-mode-shinsei').click();
    const cur = page.getByTestId('guide-current');
    await page.getByTestId('guide-do').click();
    await expect(cur).toHaveAttribute('data-step', 'sQuestions');
    // 2 階に洗濯機を置く（まとめてつないでも、2 階の給水ヘッダーの入口が残る）
    await page.evaluate(() => {
      const st = (window as any).__pc.getState();
      st.setActiveFloor(st.doc.building.floors[1].id);
      st.setFixtureType('washer');
      st.placeFixtureAt({ x: 4000, y: 3000 });
      st.setActiveFloor(st.doc.building.floors[0].id);
    });
    await expect(cur).toHaveAttribute('data-step', 'sConnect');
    await expect(page.getByTestId('guide-do')).toContainText('自動でつなぐ');
    await expect(page.getByTestId('guide-skip')).toHaveCount(0);
    await page.getByTestId('guide-do').click();
    await expect(page.getByTestId('guide-do')).toContainText('残りの口へ');
    await expect(page.getByTestId('guide-skip')).toBeVisible();
    await expect(cur).toContainText('つながっていない口が');
    await page.evaluate(() => (window as any).__pc.getState().clearNotice()); // まとめてつないだお知らせを閉じて手順ガイドの行を見る
    await page.screenshot({ path: evidence('guide-shinsei-04-leftover') });
    await page.getByTestId('guide-do').click();
    const st = await page.evaluate(() => { const s = (window as any).__pc.getState(); return { sel: s.selection, tool: s.tool, notice: s.notice, floor: s.activeFloorId, floors: s.doc.building.floors.map((f: any) => f.id), fx: s.selection ? s.doc.fixtures[s.selection.id] : null }; });
    expect(st.sel?.kind).toBe('fixture');
    expect(st.tool).toBe('pipe');
    expect(st.notice).toContain('つながっていません');
    expect(st.floor).toBe(st.fx.floorId);
    await expect(page.getByTestId('plan')).toBeVisible();
    await page.screenshot({ path: evidence('guide-shinsei-05-leftover-shown') });
    await page.getByTestId('guide-skip').click();
    await expect(cur).toHaveAttribute('data-step', 'sQuestions');
    await expect(page.getByTestId('guide-skip')).toHaveCount(0);
    // 書類の注意は消さない（提出書類一式でつながっていないことは知らせる）
    await page.getByTestId('guide-do').click();
    await expect(page.getByTestId('doc-center')).toContainText('つながっていない');
  });
});
