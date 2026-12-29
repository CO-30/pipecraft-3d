/** 「建物 ▸ 敷地」の設定: 敷地境界を作る・点を消す・辺を道路にする・幅員と道路名を入れる・取出し（分水栓） */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { edgeLength, siteArea } from '../model/site';
import { resolveIntake, serviceLenText } from '../model/waterIntake';
import type { WaterIntakeSettings } from '../model/doc';
import { intakeDefaultOf, resolveProfile } from '../model/municipality';
import { useProfiles } from './useProfiles';

const m3 = (mm: number) => (mm / 1000).toFixed(3);

/**
 * 道路の辺の入力欄（道路名・幅員）。辺ごとに作り直し（key）、欄が消えるとき（図面の別の辺をタップした等。blur が起きない）にも
 * 打ちかけの値をその辺に保存する
 */
function EdgeField({ edge, value, label, testId, placeholder, numeric, unit, field = 'name' }: { edge: number; value: string; label: string; testId: string; placeholder: string; numeric?: boolean; unit?: string; field?: 'name' | 'kind' }) {
  const [v, setV] = useState(value);
  const typed = useRef(value), saved = useRef(value);
  useEffect(() => { setV(value); typed.current = value; saved.current = value; }, [value]);
  const commit = (text: string) => {
    const t = text.trim();
    if (t === saved.current.trim()) return;
    if (numeric) {
      const n = Number(t);
      if (t !== '' && !(Number.isFinite(n) && n > 0 && n <= 60000)) { setV(saved.current); typed.current = saved.current; return; }
      useStore.getState().setSiteRoad(edge, { width: t === '' ? undefined : Math.round(n) });
    } else useStore.getState().setSiteRoad(edge, { [field]: t || undefined });
    saved.current = t;
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (useStore.getState().doc.site?.roads?.some((r) => r.edge === edge)) commit(typed.current); }, []);
  const input = (
    <input data-testid={testId} value={v} placeholder={placeholder} {...(numeric ? { type: 'number', inputMode: 'decimal' as const } : {})}
      onChange={(e) => { setV(e.target.value); typed.current = e.target.value; }} onBlur={() => commit(v)}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
  return <label className="field inline">{label}{unit ? <span className="unit-input">{input}<span>{unit}</span></span> : input}</label>;
}

const DIRS: [number, string][] = [[0, '上'], [45, '右上'], [90, '右'], [135, '右下'], [180, '下'], [225, '左下'], [270, '左'], [315, '左上']];

/** 真北の向き（申請の平面図の方位記号）。8 方向から選ぶか、角度(°)を入れる。空なら方位記号を描かない */
function NorthField() {
  const north = useStore((s) => s.doc.site?.north);
  const [deg, setDeg] = useState(north === undefined ? '' : String(north));
  useEffect(() => setDeg(north === undefined ? '' : String(north)), [north]);
  const set = (v: number | undefined) => { if (v !== north) useStore.getState().updateSite({ north: v }); };
  const commitDeg = (input: HTMLInputElement) => {
    const back = () => setDeg(north === undefined ? '' : String(north));
    // 打ちかけ（「-」だけ等）は空として届くので、消したことにしない
    if (input.validity?.badInput) return back();
    const t = deg.trim();
    if (t === '') return set(undefined);
    const n = Number(t);
    if (!Number.isFinite(n)) return back();
    const v = ((Math.round(n) % 360) + 360) % 360;
    setDeg(String(v)); // 15.4 → 15、375 → 15 のように、入る値を欄にも出す
    set(v);
  };
  const sel = north === undefined ? '' : DIRS.some(([d]) => d === north) ? String(north) : 'other';
  return (
    <div data-testid="site-north-field">
      <div className="ptitle">方位（真北の向き）</div>
      <label className="field inline">図面で北は
        <select data-testid="site-north" value={sel} onChange={(e) => { if (e.target.value !== 'other') set(e.target.value === '' ? undefined : Number(e.target.value)); }}>
          <option value="">未設定</option>
          {DIRS.map(([d, l]) => <option key={d} value={d}>{l}（{d}°）</option>)}
          {sel === 'other' && <option value="other">{north}°</option>}
        </select>
      </label>
      <label className="field inline">角度（上から時計回り）
        <span className="unit-input"><input data-testid="site-north-deg" type="number" inputMode="numeric" value={deg} placeholder="例: 15"
          onChange={(e) => setDeg(e.target.value)} onBlur={(e) => commitDeg(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} /><span>°</span></span>
      </label>
      {north === undefined
        ? <p className="muted small" data-testid="site-north-none">未設定のときは、排水平面図・給水平面図に方位記号を描きません。配置図の方位（真北の矢印）を見て入れてください（「図面から自動で3Dにする」で配置図を選ぶと、矢印から読み取って入ります）。</p>
        : <p className="muted small">排水平面図・給水平面図の右上に方位記号（N）を描きます。</p>}
    </div>
  );
}

/** 欄の値を blur で確定する小さな入力（取出し用） */
function CommitInput({ testId, value, placeholder, numeric, unit, onCommit }: { testId: string; value: string; placeholder: string; numeric?: boolean; unit?: string; onCommit: (t: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const input = (
    <input data-testid={testId} value={v} placeholder={placeholder} {...(numeric ? { type: 'number', inputMode: 'decimal' as const } : {})}
      onChange={(e) => setV(e.target.value)} onBlur={() => { onCommit(v); setV(value); }} // 弾かれた値を欄に残さない（保存されれば value が変わって追いつく）
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
  return unit ? <span className="unit-input">{input}<span>{unit}</span></span> : input;
}

/**
 * 取出し（分水栓）: 位置は量水器と道路から自動。ここでは配水管の管種・径・位置と引込の管種だけ手直しする。
 * 自治体の標準（無ければ HIVP・50・HI）のままなら waterIntake に何も保存しない（古い保存と同じ形のまま）
 */
function IntakeSection() {
  const doc = useStore((s) => s.doc);
  const profile = resolveProfile(doc.site?.municipalityProfileId, useProfiles((q) => q.user));
  const std = intakeDefaultOf(profile);
  const r = resolveIntake(doc, profile);
  const w = doc.site?.waterIntake;
  const set = (patch: Partial<WaterIntakeSettings>) => {
    const merged: WaterIntakeSettings = { ...w, ...patch };
    for (const k of Object.keys(merged) as (keyof WaterIntakeSettings)[]) if (merged[k] === undefined) delete merged[k];
    useStore.getState().updateSite({ waterIntake: Object.keys(merged).length ? merged : undefined });
  };
  if ('reason' in r) {
    return (
      <div data-testid="intake-section">
        <div className="ptitle">取出し（分水栓）</div>
        <p className="muted small" data-testid="intake-reason">{r.reason}</p>
      </div>
    );
  }
  const setMain = (material: string, diameter: number) => set({ main: material === std.main.material && diameter === std.main.diameter ? undefined : { material, diameter } });
  return (
    <div data-testid="intake-section">
      <div className="ptitle">取出し（分水栓）</div>
      <p className="muted small">分水栓は量水器から配水管へいちばん近い点に描きます（引込 {serviceLenText(r.serviceLenMm)}m・{r.service.material}{r.service.diameter}）。</p>
      <label className="field inline">配水管の管種
        <CommitInput testId="intake-main-material" value={r.main.material} placeholder={std.main.material} onCommit={(t) => setMain(t.trim() || std.main.material, r.main.diameter)} />
      </label>
      <label className="field inline">配水管の径
        <CommitInput testId="intake-main-diameter" value={String(r.main.diameter)} placeholder={String(std.main.diameter)} numeric unit="mm"
          onCommit={(t) => { const n = Number(t.trim()); if (t.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 1000) setMain(r.main.material, Math.round(n)); }} />
      </label>
      <label className="field inline">道路境界から配水管まで
        <CommitInput testId="intake-main-offset" value={w?.mainOffset ? String(w.mainOffset) : ''} placeholder="自動（幅員の1/4）" numeric unit="mm"
          onCommit={(t) => { const n = Number(t.trim()); if (t.trim() === '') { if (w?.mainOffset) set({ mainOffset: undefined }); } else if (Number.isFinite(n) && n > 0 && n <= 50000) set({ mainOffset: Math.round(n) }); }} />
      </label>
      <label className="field inline">引込の管種
        <select data-testid="intake-service" value={r.service.material} onChange={(e) => set({ service: e.target.value === std.service ? undefined : { material: e.target.value as 'HI' | 'SUS' | 'PE' } })}>
          {([['HI', 'HI'], ['SUS', 'SUS（ステンレス）'], ['PE', 'PE（ポリエチレン）']] as const).map(([v, l]) => <option key={v} value={v}>{l}{v === std.service ? '（標準）' : ''}</option>)}
        </select>
      </label>
      {profile.water?.intakeDefault && (!w?.main || !w?.service) && <p className="small warn" data-testid="intake-default-note">初めの値（配水管 {std.main.material}φ{std.main.diameter}・引込 {std.service}）は、{profile.id === 'standard' ? '南部水道企業団' : profile.name}で受理された図面 1 件に合わせた標準です。現場の本管と合っているか確かめてください。</p>}
      <p className="muted small">給水平面図に 配水管・サドル分水栓・引込・メーター部材の枠（自治体の文言）を描きます。</p>
    </div>
  );
}

export function SitePanel() {
  const site = useStore((s) => s.doc.site);
  const sel = useStore((s) => s.selection);
  const st = useStore.getState();
  const pts = site?.boundary;
  if (!pts?.length) {
    return (
      <div className="props" data-testid="site-panel">
        <div className="ptitle">敷地境界・道路</div>
        <p className="muted small">敷地境界はまだありません。指で敷地のまわりを 1 周なぞって描くか、建物のまわりの四角から始めて点を動かします（いちばん下の階に描きます）。</p>
        <button className="primary" data-testid="site-rect" onClick={() => st.siteRectAroundBuilding()}>🏠 建物のまわりに四角で作る</button>
        <NorthField />
        <IntakeSection />
      </div>
    );
  }
  const roads = site?.roads ?? [];
  const area = siteArea(pts) / 1e6;
  const vi = sel?.kind === 'siteVertex' ? Number(sel.id) : -1;
  const ei = sel?.kind === 'siteEdge' ? Number(sel.id) : -1;
  const road = ei >= 0 ? roads.find((r) => r.edge === ei) : undefined;
  return (
    <div className="props" data-testid="site-panel">
      <div className="ptitle">敷地境界 {pts.length} 辺・<b data-testid="site-area">{area.toFixed(2)}</b>㎡
        {site?.siteAreaRead ? <span className="muted small">（図面の敷地面積 {site.siteAreaRead}㎡）</span> : null}</div>
      {site?.boundaryFrom === 'drawing' && <p className="muted small" data-testid="site-from-drawing">図面から読みました。図面と合っているか確かめてください。</p>}
      {!roads.length && <p className="small warn" data-testid="site-no-road">⚠ 道路に面する辺がありません。道路側の辺をタップして「道路に面する」にしてください。</p>}
      {roads.some((r) => !r.width) && <p className="small warn" data-testid="site-no-width">⚠ 幅員が入っていない道路があります（図面に書けません）。</p>}
      {vi >= 0 && pts[vi] && (
        <>
          <div className="ptitle">点 {vi + 1}</div>
          <p className="muted small">ドラッグで動かせます。</p>
          <button className="danger" data-testid="site-vertex-del" disabled={pts.length <= 3} onClick={() => st.removeSiteVertex(vi)}>この点を消す</button>
        </>
      )}
      {ei >= 0 && pts[ei] && (
        <>
          <div className="ptitle">辺 {ei + 1}（長さ <b data-testid="site-edge-len">{m3(edgeLength(pts, ei))}</b>m）</div>
          <label className="field inline"><input type="checkbox" data-testid="site-edge-road" checked={!!road} onChange={(e) => st.setSiteRoad(ei, e.target.checked ? {} : null)} /> 道路に面する（道路境界線）</label>
          {road && (
            <>
              <EdgeField key={'w' + ei} edge={ei} value={road.width ? String(road.width) : ''} label="道路幅員" unit="mm" numeric testId="site-road-width" placeholder="例: 5000" />
              {!road.width && road.widthGuess && (
                <p className="small" data-testid="site-width-guess">図面の線の間隔からは約 {road.widthGuess.toLocaleString('en-US')}mm（目安）。図面の数字と合っていれば
                  <button data-testid="site-width-guess-use" onClick={() => st.setSiteRoad(ei, { width: road.widthGuess })}>この値を使う</button></p>
              )}
              <EdgeField key={'n' + ei} edge={ei} value={road.name ?? ''} label="道路名" testId="site-road-name" placeholder="例: 町道292号" />
              <EdgeField key={'k' + ei} edge={ei} value={road.kind ?? ''} label="道路の種類" field="kind" testId="site-road-kind" placeholder="例: 法42条1項1号" />
            </>
          )}
          <button data-testid="site-edge-split" onClick={() => st.insertSiteVertex(ei)}>この辺の真ん中に点を足す</button>
        </>
      )}
      {vi < 0 && ei < 0 && <p className="muted small">点をドラッグで動かします。辺をタップすると、道路に面するか・幅員・道路名を入れられます。</p>}
      <button className="danger" data-testid="site-clear" onClick={() => st.setSiteBoundary(null)}>敷地境界を消す（描き直す）</button>
      <NorthField />
      <IntakeSection />
    </div>
  );
}
