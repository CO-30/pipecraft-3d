/**
 * 積算画面（数量・部品・単価・見積・要確認）と、PC 下部の積算結果の帯。
 * 表示はすべて computeEstimate(doc) から作る（保存しない）。
 */
import { unconfirmedWallCount } from '../model/sketch';
import { fittingContext, penetrationsOf } from '../model/obstacles';
import type { Doc } from '../model/doc';
import { useEffect, useMemo, useState } from 'react';
import { useDialogFocus } from './useDialogFocus';
import { useStore } from '../state/store';
import {
  computeEstimate, defaultEstimate, isRegNo, normalizeRegNo, roundYen, defaultSaleUnit, fittingSpec, formatLength, pipeSpec, priceLineName, roundTo, saleUnitLabel,
  type Estimate, type EstimateSettings, type FittingLine, type Issue, type PipeLine, type SaleUnit,
} from '../model/estimate';
import { ISSUE_LABEL, yen } from '../export/report';
import { PB_CATALOG_SOURCE, CATALOG_SOURCE, catalogFittingPrice, catalogPipePrice, catalogSupportPrice, SUPPORT_CATALOG_SOURCE } from '../model/priceCatalog';
import { KISO_CATALOG_SOURCE } from '../model/kisoSleeve';
import { defaultConsumableSettings, type ConsumableSettings } from '../model/consumables';
import { defaultSupportSettings, SUBSTRATE_LABEL, type SupportSettings } from '../model/supports';
import type { SupportLine } from '../model/estimate';
import { NumField, OptNumField } from './Panels';
import { usePrefs } from './prefs';
import { locateTarget } from './drainLocate';

export function useEstimate(): Estimate {
  const doc = useStore((s) => s.doc);
  return useMemo(() => computeEstimate(doc), [doc]);
}

type Tab = 'qty' | 'parts' | 'price' | 'quote' | 'issues';
export type EstTab = Tab;
/** タブごとの1行説明（初めての人向け） */
const TAB_HELP: Record<Tab, string> = {
  qty: '配管の種類・太さごとの長さと発注数量。長さの元は「実測」＝現場で測った長さ、「モデル」＝図面・3Dの経路から計算した長さです',
  parts: '継手（エルボ・チーズなど）・支持金具・器具の数。配管のつながり方から自動で数えています',
  price: '材料と工事の単価。参考単価が入っている所も、お店の値段に合わせて直せます',
  quote: '数量×単価の金額と合計。お客様に渡す「見積書PDF」と、数量表・要確認つきの「社内用PDF」・Excel を出力できます',
  issues: '自動で決められなかった所や、単価が未設定の所。タップするとその場所へ移動します',
};

/** 要確認のうち、配管・部品の形の問題（単価の未設定は別に数える） */
const realIssues = (issues: { kind: string }[]) => issues.filter((i) => i.kind !== 'noPrice');

export function EstimateBar({ onOpen, onIssues }: { onOpen: () => void; onIssues?: () => void }) {
  const est = useEstimate();
  const real = realIssues(est.issues).length;
  const noPrice = est.issues.length - real;
  return (
    <div className="est-bar" data-testid="estimate-bar">
      <span>材料費 <b>{yen(est.materialTotal)}</b></span>
      <span>施工費 <b>{yen(est.laborTotal)}</b></span>
      <span>合計（税込） <b data-testid="bar-total">{yen(est.total)}</b></span>
      {real > 0 && <button className="warn linkish" data-testid="bar-issues" onClick={onIssues ?? onOpen}>⚠ 要確認 {real}件</button>}
      {noPrice > 0 && <span className="muted small" data-testid="bar-noprice">単価未設定 {noPrice}件</span>}
      <button onClick={onOpen}>積算・見積を開く</button>
    </div>
  );
}

export function EstimateScreen({ onClose, initialTab = 'qty' }: { onClose: () => void; initialTab?: Tab }) {
  const dlgRef = useDialogFocus();
  const est = useEstimate();
  const [tab, setTab] = useState<Tab>(initialTab);
  const unit = usePrefs((s) => s.lengthUnit);
  const unsetWalls = useStore((s) => unconfirmedWallCount(s.doc.building));
  const setUnit = usePrefs((s) => s.setLengthUnit);
  const tabs: [Tab, string][] = [['qty', '数量'], ['parts', '部品'], ['price', '単価'], ['quote', '見積'], ['issues', `要確認${realIssues(est.issues).length ? `(${realIssues(est.issues).length})` : ''}`]];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      (document.activeElement as HTMLElement | null)?.blur?.(); // 入力中の値を確定してから閉じる
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="estimate" data-testid="estimate-screen" ref={dlgRef} role="dialog" aria-label="積算・見積">
      <header>
        <button className="back" data-testid="close-estimate" onClick={onClose}>‹ 図面へ</button>
        <strong>積算・見積</strong>
        <span className="est-total">合計 <b data-testid="est-total">{yen(est.total)}</b></span>
        <div className="seg-btns small">
          {(['mm', 'm'] as const).map((u) => <button key={u} className={unit === u ? 'on' : ''} onClick={() => setUnit(u)}>{u}</button>)}
        </div>
        <ExportButtons />
      </header>
      {unsetWalls > 0 && <p className="est-provisional" role="note" data-testid="est-provisional">寸法未確定の壁が {unsetWalls} 本あります。数量は仮の値です（壁を選んで「📏 外形の寸法を順番に入れる」）</p>}
      <nav className="seg-btns full est-tabs">
        {tabs.map(([t, l]) => <button key={t} data-testid={`tab-${t}`} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{l}</button>)}
      </nav>
      <p className="tab-help" data-testid="tab-help">{TAB_HELP[tab]}</p>
      <div className="est-body">
        {tab === 'qty' && <QuantityTab est={est} />}
        {tab === 'parts' && <PartsTab est={est} onIssue={() => setTab('issues')} />}
        {tab === 'price' && <PriceTab est={est} />}
        {tab === 'quote' && <QuoteTab est={est} />}
        {tab === 'issues' && <IssuesTab est={est} onClose={onClose} onPrice={() => setTab('price')} />}
      </div>
    </div>
  );
}

function QuantityTab({ est }: { est: Estimate }) {
  const unit = usePrefs((s) => s.lengthUnit);
  if (!est.pipes.length) return <p className="empty">配管・配線がありません。図面で描くと自動で集計されます。</p>;
  return (
    <div className="table-wrap">
      <table className="est-table" data-testid="qty-table">
        <thead><tr><th>種類</th><th>仕様</th><th>使用長</th><th>計測</th><th>余長込み</th><th>販売単位</th><th>発注数量</th><th>施工数量</th></tr></thead>
        <tbody>
          {est.pipes.map((p) => (
            <tr key={p.key}>
              <td>{p.name}</td><td>{pipeSpec(p)}</td>
              <td className="num" data-testid="qty-used">{formatLength(p.usedLength, unit)}</td>
              <td>{p.fieldCount && p.modelCount ? `実測${p.fieldCount}・モデル${p.modelCount}` : p.fieldCount ? '実測' : 'モデル'}</td>
              <td className="num">{formatLength(p.needLength, unit)}</td>
              <td>{saleUnitLabel(p.saleUnit)}</td>
              <td className="num" data-testid="qty-order"><b>{p.orderQty}{p.orderUnit}</b></td>
              <td className="num">{p.laborQty}m</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">使用長は現場実測長を優先し、ない区間は3Dモデルの経路長です。必要長 = 使用長 ×（1＋余長率）を販売単位に切り上げて発注数量にしています。</p>
    </div>
  );
}

/** 継手の内訳（梁かわし 4・軒下 2・出隅・入隅 1 など） */
function contextNote(doc: Doc, nodeIds: string[]): string {
  const c = new Map<string, number>();
  for (const id of nodeIds) { const k = fittingContext(doc, id); if (k) c.set(k, (c.get(k) ?? 0) + 1); }
  return [...c].map(([k, n]) => `${k} ${n}`).join('・');
}

function PartsTab({ est, onIssue }: { est: Estimate; onIssue: () => void }) {
  const doc = useStore((s) => s.doc);
  const sleeves = useMemo(() => penetrationsOf(doc), [doc]);
  const confirm = est.nodeFittings.filter((n) => n.needsConfirm).length;
  return (
    <div className="table-wrap">
      {confirm > 0 && <p className="warn">⚠ 自動判定できない点が {confirm}か所あります。<button onClick={onIssue}>確認する</button></p>}
      {est.fittings.length === 0 ? <p className="empty">接続部品はありません。</p> : (
        <table className="est-table" data-testid="parts-table">
          <thead><tr><th>部品</th><th>仕様</th><th>個数</th><th>備考</th></tr></thead>
          <tbody>
            {est.fittings.map((f) => (
              <tr key={f.key}><td>{f.name}</td><td>{fittingSpec(f)}</td><td className="num"><b>{f.count}</b></td>
                <td className="small" data-testid="fitting-note">{[f.stockJoints ? `定尺の継ぎ足し ${f.stockJoints}個を含む` : '', contextNote(doc, f.nodeIds)].filter(Boolean).join('／')}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">点ごとの部品は、図面で点を選んで「部品」から確定・変更できます。</p>
      {sleeves.length > 0 && <p className="warn" data-testid="sleeve-note">⚠ 貫通（スリーブ）{sleeves.length}か所: 構造の確認が必要です（要確認タブ）。スリーブの部材・単価は「単価」タブの「その他」に入れてください</p>}
      <h3 className="h-sub">支持金具・ビス</h3>
      {est.supports.length === 0 ? <p className="empty">支持金具はありません（配線のみ、または「単価」タブで集計しない設定）。</p> : (
        <table className="est-table" data-testid="supports-table">
          <thead><tr><th>品名</th><th>仕様</th><th>数量</th><th>備考</th></tr></thead>
          <tbody>
            {est.supports.map((l) => (
              <tr key={l.key}><td>{l.name}</td><td>{l.spec}</td><td className="num"><b>{l.count}</b>{l.unit}</td><td className="small">{l.note}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <h3 className="h-sub">シールテープ・接着剤</h3>
      {est.consumables.length === 0 ? <p className="empty">ネジ・接着の継手がありません（または「単価」タブで集計しない設定）。</p> : (
        <table className="est-table" data-testid="consumables-table">
          <thead><tr><th>品名</th><th>仕様</th><th>数量</th><th>備考</th></tr></thead>
          <tbody>
            {est.consumables.map((l) => (
              <tr key={l.key}><td>{l.name}</td><td>{l.spec}</td><td className="num"><b>{l.count}</b>{l.unit}</td><td className="small">{l.note}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <h3 className="h-sub">基礎の貫通・屋外の立上り</h3>
      {est.kiso.length === 0 ? <p className="empty">基礎を通る配管がありません（または「単価」タブで集計しない設定）。</p> : (
        <table className="est-table" data-testid="kiso-table">
          <thead><tr><th>品名</th><th>仕様</th><th>数量</th><th>備考</th></tr></thead>
          <tbody>
            {est.kiso.map((l) => (
              <tr key={l.key}><td>{l.name}</td><td>{l.spec}</td><td className="num"><b>{l.count}</b>{l.unit}</td><td className="small">{l.note}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <h3 className="h-sub">器具・ます</h3>
      {est.equipment.length === 0 ? <p className="empty">器具・ますがありません（または「単価」タブで見積に入れない設定）。</p> : (
        <table className="est-table" data-testid="equipment-table">
          <thead><tr><th>品名</th><th>仕様</th><th>数量</th><th>備考</th></tr></thead>
          <tbody>
            {est.equipment.map((l) => (
              <tr key={l.key}><td>{l.name}</td><td>{l.spec}</td><td className="num"><b>{l.count}</b>{l.unit}</td><td className="small">{l.note}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">外まわりの基礎を地面の下でくぐる排水は前澤化成「基礎貫通スリーブ」排水用 KSA、給水・給湯は給水用 KSS（さや管・フレキ管・パッキン・スリーブホルダー 2 個のセット）。高さ H は図の立ち下げの高さに一番近い品番。床下で中の基礎（立上り）を通る所は貫通パイプ（VU 管。排水 φ125、給水・給湯 φ50 に 5 本まで）を切って使う本数です。外で立ち上げて基礎を抜ける給水・給湯はコーキングのか所、屋外の立上りは地上の部分を φ40 のさや管で保護する長さ、給湯器の口はベンリカンの本数です。</p>
      <p className="muted small">シールテープは水栓・給湯器などネジでつなぐ箇所ごと（13・16 は0.5m、20 は0.7m、25 は0.9m、それ以上 1.2m）、接着剤は塩ビ継手の受口ごとの目安量（φ13 約1g〜φ100 約20g）から巻・缶に切り上げ。HIVP=HI用、VP・VU=VP用、HTVP=HT用。</p>
      <p className="muted small">床から400mm以内の排水横管はレベルバンド、その他の配管はサドルバンド。継手で区切られた区間ごとに「長さ÷支持間隔」（最低1個）。区間ごとの変更は図面で配管を選んで「支持金具」から。</p>
    </div>
  );
}

const SALE_PRESETS: [string, SaleUnit][] = [
  ['1m単位', { kind: 'perLength', step: 1000 }], ['2m単位', { kind: 'perLength', step: 2000 }],
  ['定尺4m', { kind: 'straight', length: 4000 }], ['定尺5m', { kind: 'straight', length: 5000 }],
  ['50m巻', { kind: 'roll', length: 50000 }], ['100m巻', { kind: 'roll', length: 100000 }],
];
const sameUnit = (a: SaleUnit, b: SaleUnit) => a.kind === b.kind && (a.kind === 'perLength' ? a.step === (b as { step: number }).step : (a as { length: number }).length === (b as { length: number }).length);

function SaleUnitField({ line }: { line: PipeLine }) {
  const st = useStore.getState();
  const cur = line.saleUnit;
  const preset = SALE_PRESETS.findIndex(([, u]) => sameUnit(u, cur));
  const [custom, setCustom] = useState(preset < 0);
  const save = (u: SaleUnit) => st.setPrice(line.key, { material: line.price?.material ?? 0, labor: line.price?.labor ?? 0, saleUnit: u });
  const size = cur.kind === 'perLength' ? cur.step : cur.length;
  return (
    <div className="row">
      <select data-testid="sale-unit" value={custom ? 'custom' : String(preset)} onChange={(e) => {
        if (e.target.value === 'custom') { setCustom(true); return; }
        setCustom(false);
        save(SALE_PRESETS[Number(e.target.value)][1]);
      }}>
        {SALE_PRESETS.map(([l], i) => <option key={l} value={String(i)}>{l}</option>)}
        <option value="custom">任意</option>
      </select>
      {custom && (
        <>
          <select value={cur.kind} onChange={(e) => {
            const k = e.target.value as SaleUnit['kind'];
            save(k === 'perLength' ? { kind: k, step: size } : { kind: k, length: size });
          }}>
            <option value="perLength">長さ単位</option><option value="straight">定尺（本）</option><option value="roll">巻</option>
          </select>
          <NumField label="" value={size} min={1} onCommit={(v) => save(cur.kind === 'perLength' ? { kind: 'perLength', step: v } : { kind: cur.kind, length: v })} />
        </>
      )}
    </div>
  );
}

function PriceRow({ line, pipe }: { line: PipeLine | FittingLine; pipe: boolean }) {
  const st = useStore.getState();
  const saleUnit = pipe ? (line as PipeLine).saleUnit : undefined;
  const set = (patch: { material?: number; labor?: number }) =>
    st.setPrice(line.key, { material: line.price?.material ?? 0, labor: line.price?.labor ?? 0, ...(line.price?.saleUnit ? { saleUnit: line.price.saleUnit } : {}), ...patch });
  const hasCatalog = pipe
    ? catalogPipePrice(line as PipeLine, defaultSaleUnit(line as PipeLine)) !== undefined // 戻すと販売単位も既定（塩ビ=定尺4m・PB=巻）に戻るので参考単価の有無だけで判定
    : catalogFittingPrice((line as FittingLine).type, line as FittingLine, (line as FittingLine).size) !== undefined;
  const matUnit = !saleUnit ? '円/個' : saleUnit.kind === 'perLength' ? '円/m' : saleUnit.kind === 'straight' ? '円/本' : '円/巻';
  return (
    <div className="price-row" data-testid="price-row" data-key={line.key}>
      <div className="pname-s">{priceLineName(line)}
        {line.priceSource === 'none' && <span className="warn small"> 未登録</span>}
        {line.priceSource === 'catalog' && <span className="tag-cat small" data-testid="price-catalog"> メーカー参考単価</span>}
        {line.priceSource === 'user' && hasCatalog && <button className="small" data-testid="price-reset" onClick={() => st.setPrice(line.key, undefined)}>参考単価に戻す</button>}</div>
      <div className="row">
        <NumField label="材料単価" unit={matUnit} decimals={2} value={line.price?.material ?? 0} min={0} testId="price-material" onCommit={(v) => set({ material: v })} />
        <NumField label="施工単価" unit={pipe ? '円/m' : '円/個'} decimals={2} value={line.price?.labor ?? 0} min={0} testId="price-labor" onCommit={(v) => set({ labor: v })} />
        {pipe && <SaleUnitField line={line as PipeLine} />}
      </div>
    </div>
  );
}

function PriceTab({ est }: { est: Estimate }) {
  const settings = useStore((s) => s.doc.estimate) ?? defaultEstimate();
  const st = useStore.getState();
  return (
    <div className="price-tab">
      <section>
        <h3>現場の設定</h3>
        <div className="row">
          <label className="field inline">既定の余長
            <select data-testid="default-extra" value={[0, 0.05, 0.1].includes(settings.extraRate) ? String(settings.extraRate) : 'custom'}
              onChange={(e) => e.target.value !== 'custom' && st.updateEstimate({ extraRate: Number(e.target.value) })}>
              <option value="0">なし</option><option value="0.05">5%</option><option value="0.1">10%</option><option value="custom">任意</option>
            </select></label>
          <OptNumField label="余長率" unit="%" max={1000} value={roundTo(settings.extraRate * 100, 3)} onCommit={(v) => st.updateEstimate({ extraRate: (v ?? 0) / 100 })} />
          <OptNumField label="消費税" unit="%" max={100} testId="tax-rate" value={roundTo(settings.taxRate * 100, 3)} onCommit={(v) => st.updateEstimate({ taxRate: (v ?? 0) / 100 })} />
        </div>
        <div className="row">
          <label className="field inline">諸経費
            <select data-testid="overhead-mode" value={settings.overhead.mode} onChange={(e) => st.updateEstimate({ overhead: { mode: e.target.value as 'rate' | 'amount', value: 0 } })}>
              <option value="rate">率（%）</option><option value="amount">金額（円）</option>
            </select></label>
          {settings.overhead.mode === 'rate'
            ? <OptNumField label="" unit="%" max={1000} testId="overhead-value" value={roundTo(settings.overhead.value * 100, 3)} onCommit={(v) => st.updateEstimate({ overhead: { mode: 'rate', value: (v ?? 0) / 100 } })} />
            : <OptNumField label="" unit="円" testId="overhead-value" value={settings.overhead.value} onCommit={(v) => st.updateEstimate({ overhead: { mode: 'amount', value: v ?? 0 } })} />}
        </div>
      </section>
      <section>
        <h3>配管・配線の単価</h3>
        {est.pipes.length === 0 && <p className="muted">配管・配線がありません。</p>}
        {est.pipes.map((p) => <PriceRow key={p.key} line={p} pipe />)}
      </section>
      <section>
        <h3>部品の単価</h3>
        {est.fittings.length === 0 && <p className="muted">部品がありません。</p>}
        {est.fittings.map((f) => <PriceRow key={f.key} line={f} pipe={false} />)}
      </section>
      <section>
        <h3>支持金具・ビス・消耗品の単価</h3>
        <SupportSettingsForm />
        {est.supports.map((l) => <SupportPriceRow key={l.key} line={l} />)}
        <ConsumableSettingsForm />
        {est.consumables.map((l) => <SupportPriceRow key={l.key} line={l} />)}
        <KisoSettingsForm />
        {est.kiso.map((l) => <SupportPriceRow key={l.key} line={l} />)}
        <p className="muted small" data-testid="kiso-catalog-note">基礎貫通スリーブの参考単価は {KISO_CATALOG_SOURCE} です。スリーブ用 VU 管は 4m 1本の価格です。</p>
        <p className="muted small" data-testid="support-catalog-note">支持金具・ビス・キリはメーカー希望価格のない「オープン価格」品のため、参考単価は {SUPPORT_CATALOG_SOURCE} です（サドル: 昭和コーポレーション ステンレス片サドル、コンクリートビス: マーベル SCS-432、ステンレスビス: 皿木ねじ 4.1×38、キリ: 大西工業 No.24 3.4mm）。レベルバンドはサイズ別の価格が得られないため入力してください。シールテープは日東電工 ニトフロン No.95S 13mm×15m、接着剤はクボタケミックス HI用・HT用 500g の通販税抜価格です。VP・VU用の接着剤は入力してください。</p>
      </section>
      <section>
        <h3>器具・ますの単価</h3>
        <EquipmentSettingsForm />
        {est.equipment.map((l) => <SupportPriceRow key={l.key} line={l} />)}
        <p className="muted small" data-testid="equipment-note">器具・ますには参考単価がありません。単価を入れたものだけ見積書に載ります。お施主様の支給・別途の器具は、材料単価を 0、施工単価に取付費を入れると取付だけが載ります。既設・公共マス・電気と空調の器具は数えません（必要なら見積タブの「その他」に）。</p>
      </section>
      <p className="muted small">単価はこの現場に保存されます。材料費 = 発注数量 × 材料単価、施工費 = 施工数量 × 施工単価（行ごとに円未満四捨五入）。</p>
      <p className="muted small" data-testid="catalog-note">「メーカー参考単価」は {CATALOG_SOURCE} の材料価格です（配管は定尺4mのとき）。ポリブテン管（PB）と継手は {PB_CATALOG_SOURCE}（管は巻・m・直管）。実際の仕入れ値に合わせて上書きしてください。施工単価は含まれません。材質を空欄にした配管は、給水=HIVP・給湯=HTVP・排水/汚水/通気/ドレン=VP として扱います（「自動」で描いた建物の中の給水・給湯は PB）。</p>
      <section>
        <h3>販売単位の目安</h3>
        <p className="muted small">配管は {saleUnitLabel(defaultSaleUnit('water'))}（PB は {saleUnitLabel(defaultSaleUnit({ system: 'water', material: 'PB保温5mm', diameter: 13 }))}・裸管 {saleUnitLabel(defaultSaleUnit({ system: 'water', material: 'PB', diameter: 13 }))}）、電気・通信・冷媒は {saleUnitLabel(defaultSaleUnit('electric'))} が初期値です。</p>
      </section>
    </div>
  );
}

function TextField({ label, value, onCommit, testId, multiline }: { label: string; value: string; onCommit: (v: string) => void; testId?: string; multiline?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text !== value) onCommit(text); };
  return (
    <label className="field">{label}
      {multiline
        ? <textarea rows={3} data-testid={testId} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} />
        : <input data-testid={testId} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />}
    </label>
  );
}

/** 発行者・条件（前の現場と同じにできる欄） */
type IssuerPatch = Pick<EstimateSettings, 'issuer' | 'regNo' | 'payment' | 'validity' | 'seal'>;

function QuoteTab({ est }: { est: Estimate }) {
  const settings = useStore((s) => s.doc.estimate) ?? defaultEstimate();
  const st = useStore.getState();
  const last = usePrefs((s) => s.lastIssuer);
  const sections: [string, string][] = [['material', '材料費'], ['labor', '施工費']];
  /** 発行者・条件を入れたら、次の現場のために端末に覚える（入れた欄だけ。保存できなかったときは覚えない） */
  const setIssuer = (patch: IssuerPatch) => {
    const before = useStore.getState().doc.estimate;
    st.updateEstimate(patch);
    if (useStore.getState().doc.estimate === before) return;
    usePrefs.getState().rememberIssuer(patch);
  };
  const noPrice = est.issues.filter((i) => i.kind === 'noPrice').length;
  const issuerEmpty = ![settings.issuer, settings.regNo, settings.payment, settings.validity].some((x) => x?.trim()) && !settings.seal;
  const regNo = settings.regNo ?? '';
  return (
    <div className="quote-tab">
      {issuerEmpty && last && (
        <p className="row" data-testid="q-last-note">
          <button data-testid="q-use-last" onClick={() => st.updateEstimate({ issuer: last.issuer ?? '', regNo: last.regNo ?? '', payment: last.payment ?? '', validity: last.validity ?? '', seal: last.seal === true })}>前の現場と同じ発行者・条件を入れる</button>
          <span className="muted small">発行者・登録番号・支払条件・有効期限・印の欄（宛名・見積番号は入れません）。この端末に覚えています</span>
          <button className="linkish small" data-testid="q-forget-last" onClick={() => usePrefs.getState().forgetIssuer()}>覚えた内容を消す</button>
        </p>
      )}
      {noPrice > 0 && <p className="warn small" data-testid="q-noprice">⚠ 単価の入っていない品目が {noPrice} あります（「単価」タブ）。見積書では、配管・部品は ¥0 で載り、器具・ますは載りません</p>}
      <section className="grid2">
        <TextField label="宛名（○○ 様）" testId="q-client" value={settings.client ?? ''} onCommit={(v) => st.updateEstimate({ client: v })} />
        <TextField label="工事名（空欄なら現場名）" testId="q-title" value={settings.title ?? ''} onCommit={(v) => st.updateEstimate({ title: v })} />
        <TextField label="見積番号" testId="q-quote-no" value={settings.quoteNo ?? ''} onCommit={(v) => st.updateEstimate({ quoteNo: v.trim() })} />
        <TextField label="有効期限（例: 発行日から30日）" testId="q-validity" value={settings.validity ?? ''} onCommit={(v) => setIssuer({ validity: v.trim() })} />
        <TextField label="発行者（会社名・住所・電話）" testId="q-issuer" multiline value={settings.issuer ?? ''} onCommit={(v) => setIssuer({ issuer: v })} />
        <TextField label="支払条件（例: 完了後 月末締め翌月末払い）" testId="q-payment" multiline value={settings.payment ?? ''} onCommit={(v) => setIssuer({ payment: v.trim() })} />
        <div>
          <TextField label="登録番号（インボイス・T＋13桁）" testId="q-reg-no" value={regNo} onCommit={(v) => setIssuer({ regNo: normalizeRegNo(v) })} />
          {regNo && !isRegNo(regNo) && <p className="warn small" data-testid="q-reg-no-warn">⚠ 登録番号は T＋13桁の数字です（今: {regNo}）</p>}
          <label className="field inline"><input type="checkbox" data-testid="q-seal" checked={!!settings.seal} onChange={(e) => setIssuer({ seal: e.target.checked })} /> 発行者の横に印の欄を付ける</label>
        </div>
        <TextField label="備考" multiline value={settings.note ?? ''} onCommit={(v) => st.updateEstimate({ note: v })} />
      </section>
      <div className="table-wrap">
        <table className="est-table" data-testid="quote-table">
          <thead><tr><th>項目</th><th>仕様</th><th>数量</th><th>単位</th><th>単価</th><th>金額</th></tr></thead>
          {sections.map(([sec, label]) => (
            <tbody key={sec}>
              <tr className="sec"><td colSpan={6}>{label}</td></tr>
              {est.lines.filter((l) => l.section === sec).map((l, i) => (
                <tr key={`${l.priceKey}-${i}`}><td>{l.name}</td><td>{l.spec}</td><td className="num">{l.quantity}</td><td>{l.unit}</td>
                  <td className="num">{yen(l.unitPrice)}</td><td className="num">{yen(l.amount)}</td></tr>
              ))}
            </tbody>
          ))}
          <tbody>
            <tr className="sec"><td colSpan={6}>その他 <button data-testid="add-extra" onClick={() => st.addExtraItem()}>＋ 項目を追加</button></td></tr>
            {settings.extras.map((x) => <ExtraRow key={x.id} id={x.id} />)}
          </tbody>
        </table>
      </div>
      <dl className="totals" data-testid="totals">
        <dt>材料費 計</dt><dd>{yen(est.materialTotal)}</dd>
        <dt>施工費 計</dt><dd>{yen(est.laborTotal)}</dd>
        {est.extrasTotal !== 0 && <><dt>その他 計</dt><dd>{yen(est.extrasTotal)}</dd></>}
        <dt>諸経費</dt><dd data-testid="t-overhead">{yen(est.overhead)}</dd>
        <dt>小計</dt><dd data-testid="t-subtotal">{yen(est.subtotal)}</dd>
        <dt>消費税（{roundTo(settings.taxRate * 100, 1)}%）</dt><dd data-testid="t-tax">{yen(est.tax)}</dd>
        <dt className="grand">合計</dt><dd className="grand" data-testid="t-total">{yen(est.total)}</dd>
      </dl>
    </div>
  );
}

function ExtraRow({ id }: { id: string }) {
  const x = useStore((s) => s.doc.estimate?.extras.find((e) => e.id === id));
  const st = useStore.getState();
  if (!x) return null;
  return (
    <tr className="extra-row">
      <td colSpan={2}><input key={x.name} aria-label="項目名" data-testid="extra-name" defaultValue={x.name} onBlur={(e) => e.target.value !== x.name && st.updateExtraItem(id, { name: e.target.value })} /></td>
      <td><input key={x.quantity} aria-label="数量" type="number" inputMode="decimal" data-testid="extra-qty" defaultValue={x.quantity}
        onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n !== x.quantity) st.updateExtraItem(id, { quantity: n }); }} /></td>
      <td><input key={x.unit} aria-label="単位" defaultValue={x.unit} onBlur={(e) => e.target.value !== x.unit && st.updateExtraItem(id, { unit: e.target.value })} /></td>
      <td><input key={x.unitPrice} aria-label="単価" type="number" inputMode="numeric" data-testid="extra-price" defaultValue={x.unitPrice}
        onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n !== x.unitPrice) st.updateExtraItem(id, { unitPrice: n }); }} /></td>
      <td className="num">{yen(roundYen(x.quantity * x.unitPrice))} <button className="danger" aria-label="削除" onClick={() => st.removeExtraItem(id)}>×</button></td>
    </tr>
  );
}

function IssuesTab({ est, onClose, onPrice }: { est: Estimate; onClose: () => void; onPrice: () => void }) {
  const [showPrices, setShowPrices] = useState(false);
  const go = (i: Issue) => {
    const t = i.target;
    if (t.kind === 'price') { onPrice(); return; }
    // 階を切り替えて選び、平面図をそこへ寄せる（3D だけの表示なら図面の見える表示へ）。もう無いものは選ぶだけ（今までどおり）
    const cur = useStore.getState();
    const at = locateTarget(cur.doc, { kind: t.kind, id: t.id });
    if (!at || !cur.locateInPlan(at)) { cur.setTool('select'); cur.select({ kind: t.kind, id: t.id }); }
    onClose();
  };
  if (!est.issues.length) return <p className="empty">要確認の項目はありません。</p>;
  // 配管・部品の確かめる所を先に 1 件ずつ。単価の未登録はまとめて 1 枚（埋もれないように）。開けば今までどおり 1 件ずつ
  const real = realIssues(est.issues) as Issue[];
  const prices = est.issues.filter((i) => i.kind === 'noPrice');
  const refOnly = prices.filter((i) => i.message.includes('参考単価')).length;
  const row = (i: Issue, k: number) => (
    <li key={k}>
      <span className="tag">{ISSUE_LABEL[i.kind]}</span>
      <span className="msg-s">{i.message}</span>
      <button data-testid="issue-go" onClick={() => go(i)}>{i.target.kind === 'price' ? '単価へ' : '図面で選ぶ'}</button>
    </li>
  );
  return (
    <>
      {!real.length && <p className="ok small" data-testid="issues-design-ok">✓ 配管・部品で確かめる所はありません</p>}
      <ul className="issues" data-testid="issues">
        {real.map(row)}
        {prices.length > 0 && (
          <li key="prices" className="prices" data-testid="issue-prices">
            <span className="tag">{ISSUE_LABEL.noPrice}</span>
            <span className="msg-s">単価が入っていない品目が {prices.length} あります{refOnly ? `（うち ${refOnly} は材料に参考単価を使っていて、施工単価だけ未登録）` : ''}。見積に入れる金額は「単価」タブでまとめて入れられます</span>
            <span className="row">
              <button data-testid="issue-go" onClick={onPrice}>単価へ</button>
              <button className="linkish small" aria-expanded={showPrices} onClick={() => setShowPrices(!showPrices)}>{showPrices ? '一覧を閉じる' : `一覧（${prices.length}）`}</button>
            </span>
          </li>
        )}
        {showPrices && prices.map((i, k) => row(i, real.length + 1 + k))}
      </ul>
    </>
  );
}

function ExportButtons() {
  const [busy, setBusy] = useState<'' | 'pdf' | 'pdfInternal' | 'xlsx' | 'img' | 'drawing'>('');
  const [err, setErr] = useState('');
  /** pdf＝お客様に渡す見積書だけ／pdfInternal＝社内用（数量表・器具・ます・要確認つき） */
  const run = async (kind: 'pdf' | 'pdfInternal' | 'xlsx') => {
    const { doc, meta } = useStore.getState();
    if (!meta) return;
    setBusy(kind);
    setErr('');
    try {
      const [{ buildReport, dateStamp }, { downloadBytes, safeName }] = await Promise.all([import('../export/report'), import('../export/download')]);
      const date = new Date();
      const report = buildReport(doc, { name: meta.name, address: meta.address, date });
      const base = `${safeName(meta.name)}_見積書_${dateStamp(date)}`;
      if (kind === 'pdf' || kind === 'pdfInternal') {
        const [{ buildPdf }, font] = await Promise.all([
          import('../export/pdf'),
          fetch(`${import.meta.env.BASE_URL}fonts/NotoSansJP-JIS.ttf`).then((r) => { if (!r.ok) throw new Error('フォントを読み込めません'); return r.arrayBuffer(); }),
        ]);
        const internal = kind === 'pdfInternal';
        downloadBytes(await buildPdf(report, font, internal ? 'internal' : 'customer'), internal ? `${safeName(meta.name)}_見積書_社内用_${dateStamp(date)}.pdf` : `${base}.pdf`, 'application/pdf');
      } else {
        const { buildExcel } = await import('../export/excel');
        downloadBytes(await buildExcel(report), `${base}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
    } catch (e) {
      setErr(`出力できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy('');
    }
  };
  /** 部材図: 平面・立面に継手・サドルなどを記号で描いた施工用の図（見積とは別） */
  const drawing = async () => {
    const { doc, meta } = useStore.getState();
    setBusy('drawing'); setErr('');
    try {
      const [{ buildDrawing }, { buildDrawingPdf }, { downloadBytes, safeName }, { dateStamp }, { systemColor, SYSTEMS }, font] = await Promise.all([
        import('../export/drawing'), import('../export/drawingPdf'), import('../export/download'), import('../export/report'), import('./colors'),
        fetch(`${import.meta.env.BASE_URL}fonts/NotoSansJP-JIS.ttf`).then((r) => { if (!r.ok) throw new Error('フォントを読み込めません'); return r.arrayBuffer(); }),
      ]);
      const date = new Date();
      const name = meta?.name ?? '現場';
      const colors = Object.fromEntries(SYSTEMS.map((x) => [x.id, systemColor(x.id)])) as Parameters<typeof buildDrawingPdf>[2];
      downloadBytes(await buildDrawingPdf(buildDrawing(doc), { name, date }, colors, font), `${safeName(name)}_部材図_${dateStamp(date)}.pdf`, 'application/pdf');
    } catch (e) {
      setErr(`部材図を作れませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(''); }
  };
  const image = async (kind: 'plan' | '3d') => {
    const { meta, doc, activeFloorId } = useStore.getState();
    setBusy('img'); setErr('');
    try {
      const [{ planPng, view3dPng }, { downloadBytes, safeName }, { dateStamp }] = await Promise.all([import('../export/images'), import('../export/download'), import('../export/report')]);
      const floor = doc.building.floors.find((f) => f.id === activeFloorId)?.name ?? '';
      const base = `${safeName(meta?.name ?? '現場')}_${dateStamp(new Date())}`;
      if (kind === 'plan') {
        const svg = document.querySelector<SVGSVGElement>('[data-testid="plan"]');
        if (!svg) throw new Error('2D平面図を表示してから保存してください');
        downloadBytes(await planPng(svg), `${base}_平面図_${safeName(floor)}.png`, 'image/png');
      } else {
        const c = document.querySelector<HTMLCanvasElement>('.view3d canvas');
        if (!c) throw new Error('3D表示（3D または 2D+3D）にしてから保存してください');
        downloadBytes(await view3dPng(c), `${base}_3D.png`, 'image/png');
      }
    } catch (e) {
      setErr(`画像を保存できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(''); }
  };
  return (
    <div className="row export-btns">
      <button data-testid="export-plan" disabled={!!busy} onClick={() => void image('plan')}>平面図PNG</button>
      <button data-testid="export-3d" disabled={!!busy} onClick={() => void image('3d')}>3D PNG</button>
      <button data-testid="export-pdf" title="お客様に渡す見積書（要確認・数量表は入りません）" disabled={!!busy} onClick={() => run('pdf')}>{busy === 'pdf' ? '作成中…' : '見積書PDF（お客様用）'}</button>
      <button data-testid="export-pdf-internal" title="数量表・器具・ます・要確認つき（社内で確かめる用）" disabled={!!busy} onClick={() => run('pdfInternal')}>{busy === 'pdfInternal' ? '作成中…' : '社内用PDF'}</button>
      <button data-testid="export-drawing" disabled={!!busy} onClick={() => void drawing()}>{busy === 'drawing' ? '作成中…' : '🖨 部材図PDF（金額なし）'}</button>
      <button data-testid="export-xlsx" disabled={!!busy} onClick={() => run('xlsx')}>{busy === 'xlsx' ? '作成中…' : 'Excel'}</button>
      {err && <span className="err" role="alert">{err}</span>}
    </div>
  );
}

function SupportSettingsForm() {
  const raw = useStore((s) => s.doc.estimate?.supports);
  const sst = raw ?? defaultSupportSettings();
  const st = useStore.getState();
  const set = (patch: Partial<SupportSettings>) => st.updateEstimate({ supports: { ...sst, ...patch } });
  return (
    <div className="row" data-testid="support-settings">
      <label className="field inline"><input type="checkbox" data-testid="support-enabled" checked={sst.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> 支持金具・ビスを集計する</label>
      <label className="field inline">既定の取付下地
        <select data-testid="support-substrate" value={sst.substrate} onChange={(e) => set({ substrate: e.target.value as SupportSettings['substrate'] })}>
          {(['concrete', 'wood'] as const).map((k) => <option key={k} value={k}>{SUBSTRATE_LABEL[k]}</option>)}
        </select></label>
      <NumField label="支持間隔（呼び径80以下）" value={sst.spacingSmall} min={100} onCommit={(v) => set({ spacingSmall: v })} />
      <NumField label="（100以上）" value={sst.spacingLarge} min={100} onCommit={(v) => set({ spacingLarge: v })} />
      <NumField label="ビス" unit="本/個" value={sst.screwsPerSupport} min={0} max={10} onCommit={(v) => set({ screwsPerSupport: Math.round(v) })} />
      <NumField label="キリ1本で" unit="穴" value={sst.holesPerBit} min={1} onCommit={(v) => set({ holesPerBit: Math.round(v) })} />
    </div>
  );
}

function ConsumableSettingsForm() {
  const raw = useStore((s) => s.doc.estimate?.consumables);
  const cst = raw ?? defaultConsumableSettings();
  const st = useStore.getState();
  const set = (patch: Partial<ConsumableSettings>) => st.updateEstimate({ consumables: { ...cst, ...patch } });
  return (
    <div className="row" data-testid="consumable-settings">
      <label className="field inline"><input type="checkbox" data-testid="consumable-enabled" checked={cst.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> シールテープ・接着剤を集計する</label>
      <NumField label="シールテープ1巻" unit="m" decimals={1} value={cst.tapeRoll} min={0.1} onCommit={(v) => set({ tapeRoll: v })} />
      <NumField label="接着剤1缶" unit="g" value={cst.glueCan} min={1} onCommit={(v) => set({ glueCan: v })} />
    </div>
  );
}

function KisoSettingsForm() {
  const raw = useStore((s) => s.doc.estimate?.kisoSleeve);
  const k = raw ?? { enabled: true, antiTermite: true };
  const st = useStore.getState();
  const set = (patch: Partial<typeof k>) => st.updateEstimate({ kisoSleeve: { ...k, ...patch } });
  return (
    <div className="row" data-testid="kiso-settings">
      <label className="field inline"><input type="checkbox" data-testid="kiso-enabled" checked={k.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> 基礎貫通スリーブを集計する</label>
      <label className="field inline"><input type="checkbox" data-testid="kiso-anti-termite" checked={k.antiTermite} onChange={(e) => set({ antiTermite: e.target.checked })} /> シロアリ対策品（防蟻 -B）を使う</label>
      <span className="muted small">沖縄などシロアリの多い地域では、すき間をふさぐテープ・パッキンの付いた防蟻品がおすすめです</span>
    </div>
  );
}

function EquipmentSettingsForm() {
  const raw = useStore((s) => s.doc.estimate?.equipment);
  const enabled = raw?.enabled ?? true;
  const st = useStore.getState();
  return (
    <div className="row" data-testid="equipment-settings">
      <label className="field inline"><input type="checkbox" data-testid="equipment-enabled" checked={enabled} onChange={(e) => st.updateEstimate({ equipment: { enabled: e.target.checked } })} /> 器具・ます（メーター・ヘッダー・水栓・マスなど）を見積に入れる</label>
    </div>
  );
}

function SupportPriceRow({ line }: { line: SupportLine }) {
  const st = useStore.getState();
  const set = (patch: { material?: number; labor?: number }) => st.setPrice(line.key, { material: line.price?.material ?? 0, labor: line.price?.labor ?? 0, ...patch });
  const hasCatalog = catalogSupportPrice(line.key) !== undefined;
  return (
    <div className="price-row" data-testid="price-row" data-key={line.key}>
      <div className="pname-s">{line.name} {line.spec}
        {(line.priceSource === 'none' || (line.price?.material === 0 && line.price?.labor === 0)) && <span className="warn small"> 未登録</span>}
        {line.priceSource === 'catalog' && <span className="tag-cat small"> 参考単価</span>}
        {line.priceSource === 'user' && hasCatalog && <button className="small" onClick={() => st.setPrice(line.key, undefined)}>参考単価に戻す</button>}</div>
      <div className="row">
        <NumField label="材料単価" unit={`円/${line.unit}`} decimals={2} value={line.price?.material ?? 0} min={0} testId="price-material" onCommit={(v) => set({ material: v })} />
        <NumField label="施工単価" unit={`円/${line.unit}`} decimals={2} value={line.price?.labor ?? 0} min={0} testId="price-labor" onCommit={(v) => set({ labor: v })} />
      </div>
    </div>
  );
}
