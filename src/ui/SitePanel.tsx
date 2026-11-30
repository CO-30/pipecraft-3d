/** 「建物 ▸ 敷地」の設定: 敷地境界を作る・点を消す・辺を道路にする・幅員と道路名を入れる */
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { edgeLength, siteArea } from '../model/site';
import { OptNumField } from './Panels';

const m3 = (mm: number) => (mm / 1000).toFixed(3);

function RoadName({ edge, name }: { edge: number; name?: string }) {
  const [v, setV] = useState(name ?? '');
  useEffect(() => setV(name ?? ''), [name]);
  const commit = () => { const t = v.trim(); if (t !== (name ?? '')) useStore.getState().setSiteRoad(edge, { name: t || undefined }); };
  return (
    <label className="field inline">道路名
      <input data-testid="site-road-name" value={v} placeholder="例: 町道292号" onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
    </label>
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
              <OptNumField label="道路幅員" value={road.width} positive max={60000} testId="site-road-width" placeholder="例: 5000" onCommit={(v) => st.setSiteRoad(ei, { width: v === undefined ? undefined : Math.round(v) })} />
              <RoadName edge={ei} name={road.name} />
            </>
          )}
          <button data-testid="site-edge-split" onClick={() => st.insertSiteVertex(ei)}>この辺の真ん中に点を足す</button>
        </>
      )}
      {vi < 0 && ei < 0 && <p className="muted small">点をドラッグで動かします。辺をタップすると、道路に面するか・幅員・道路名を入れられます。</p>}
      <button className="danger" data-testid="site-clear" onClick={() => st.setSiteBoundary(null)}>敷地境界を消す（描き直す）</button>
    </div>
  );
}
