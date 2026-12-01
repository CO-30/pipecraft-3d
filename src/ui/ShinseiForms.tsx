/**
 * 申請書類（申請書・製品一覧表・チェックリスト）。申請図面画面の「申請書」タブ。
 * 入力値は現場（doc.site.application）に、工事店の情報はこの端末（IndexedDB settings）に保存する。
 */
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { repo } from '../storage/instance';
import type { MunicipalityProfile } from '../model/municipality';
import { EMPTY_CONTRACTOR, withDefaults, type ApplicationValues, type Contractor, type FormField } from '../forms/types';
import { CONTRACTOR_KEY, FORM_SETS, isNanbu } from '../forms/formSets';
import type { FormWhat } from '../forms/produce';
import type { ProductMemory } from '../forms/fixtureProducts';
import { drillChecks, nanbuWarnings } from '../forms/nanbu';
import { roadValues } from '../road/fields';
import { blankPrintedFields, type BlankMark } from '../forms/required';
import { KakuninImport } from './KakuninImport';
import { ProductMakers } from './ProductMakers';
import { RoadPermitPanel } from './RoadPermitPanel';

const CONTRACTOR_FIELDS: { id: keyof Contractor; label: string; hint?: string }[] = [
  { id: 'name', label: '商号又は名称' },
  { id: 'licenseNo', label: '交付番号（給水。沖水第 n 号の n／南部水道企業団は指定工事事業者証交付番号）' },
  { id: 'sewerLicenseNo', label: '指定店（登録）番号（下水道）' },
  { id: 'zip', label: '〒' },
  { id: 'address', label: '住所' },
  { id: 'representative', label: '代表者' },
  { id: 'tel', label: '電話番号' },
  { id: 'chiefEngineer', label: '給水装置工事主任技術者' },
  { id: 'chiefEngineerNo', label: '主任技術者の免状番号' },
  { id: 'chiefEngineerTel', label: '主任技術者の携帯' },
  { id: 'drainageEngineer', label: '排水設備工事責任技術者' },
  { id: 'drainageEngineerNo', label: '責任技術者の登録番号' },
];

const fontBytes = () => fetch(`${import.meta.env.BASE_URL}fonts/NotoSansJP-JIS.ttf`).then((r) => { if (!r.ok) throw new Error('フォントを読み込めません'); return r.arrayBuffer(); });
const formBytes = (path: string) => fetch(`${import.meta.env.BASE_URL}forms/${path}`).then((r) => { if (!r.ok) throw new Error(`様式（${path}）を読み込めません`); return r.arrayBuffer(); });

export function ShinseiForms({ profile, siteName, date }: { profile: MunicipalityProfile; siteName: string; date: Date }) {
  const doc = useStore((s) => s.doc);
  const meta = useStore((s) => s.meta);
  const updateSite = useStore((s) => s.updateSite);
  const set = FORM_SETS[profile.id];
  const [contractor, setContractor] = useState<Contractor>(EMPTY_CONTRACTOR);
  const [contractorLoaded, setContractorLoaded] = useState(false);
  const [showContractor, setShowContractor] = useState(false);
  const [busy, setBusy] = useState('');
  /** 確認申請書の読み込み中の数（その間は保存・出力を止める。数えるのは、様式の切り替えで読み込みの部品が入れ替わっても早く 0 にしないため） */
  const [readCount, setReadCount] = useState(0);
  const reading = readCount > 0;
  const onReading = (b: boolean) => setReadCount((n) => Math.max(0, n + (b ? 1 : -1)));
  /** 道路の書類の作成中 */
  const [roadBusy, setRoadBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    repo.getSetting<Contractor>(CONTRACTOR_KEY).then((c) => { if (alive) { if (c) setContractor({ ...EMPTY_CONTRACTOR, ...c }); setContractorLoaded(true); } }).catch(() => { if (alive) setContractorLoaded(true); });
    return () => { alive = false; };
  }, []);

  const values: ApplicationValues = useMemo(() => (set ? withDefaults(set, doc, { name: siteName, address: meta?.address }) : {}), [set, doc, siteName, meta?.address]);
  /** 空のままだと申請書に空欄で印刷される欄（📂 提出書類一式の理由と同じ判定） */
  const blanks = useMemo(() => (set ? blankPrintedFields(set, values) : new Map<string, BlankMark>()), [set, values]);
  const groups = useMemo(() => {
    const out: { name: string; fields: FormField[] }[] = [];
    for (const f of set?.fields ?? []) {
      const g = out.find((x) => x.name === f.group) ?? (out.push({ name: f.group, fields: [] }), out[out.length - 1]);
      g.fields.push(f);
    }
    return out;
  }, [set]);

  /** 提出書類のチェック（工事に保存。外したらキーごと消す） */
  const checkKey = (label: string) => `checklist:${label}`;
  const checked = (label: string) => doc.site?.application?.[checkKey(label)] === '1';
  const setChecked = (label: string, on: boolean) => {
    const app = { ...(doc.site?.application ?? {}) };
    if (on) app[checkKey(label)] = '1'; else delete app[checkKey(label)];
    updateSite({ application: app });
  };
  const setValue = (id: string, value: string) => updateSite({ application: { ...(doc.site?.application ?? {}), [id]: value } });
  const saveContractor = async () => {
    setErr(''); setMsg('');
    try { await repo.setSetting(CONTRACTOR_KEY, contractor); setMsg('工事店の情報をこの端末に保存しました'); }
    catch (e) { setErr(`保存できませんでした: ${e instanceof Error ? e.message : String(e)}`); }
  };

  const run = async (what: FormWhat) => {
    setBusy(what); setErr(''); setMsg('');
    try {
      const [{ downloadBytes }, { produceForm }, { PRODUCT_MEMORY_KEY }] = await Promise.all([import('../export/download'), import('../forms/produce'), import('../forms/fixtureProducts')]);
      const out = await produceForm(what, {
        doc, profile, siteName, date, address: meta?.address, values, contractor,
        planEl: document.querySelector<SVGSVGElement>('[data-testid="plan"]'),
        fontBytes, formBytes, productMemory: () => repo.getSetting<ProductMemory>(PRODUCT_MEMORY_KEY),
      });
      downloadBytes(out.bytes, out.filename, out.mime);
      setMsg(out.notes.join('。'));
    } catch (e) {
      setErr(`出力できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(''); }
  };

  const onKakunin = (m: string, error?: boolean) => { if (error) { setErr(m); setMsg(''); } else { setMsg(m); setErr(''); } };
  const kakunin = <KakuninImport set={set} onMessage={onKakunin} disabled={!!busy || roadBusy || reading} onBusy={onReading} />;
  const locked = !!busy || roadBusy || reading;
  const readingNote = reading ? <p className="small muted" data-testid="forms-kakunin-wait" role="status">確認申請書を読み込んでいます。読み込みが終わるまで、保存と書類の出力は待ってください（読み込んだ値を書類に入れるため）</p> : null;
  const nanbu = isNanbu(set);
  const drill = useMemo(() => (nanbu ? drillChecks(doc, { ...roadValues(doc, { name: siteName, address: meta?.address }, contractor, {}), ...values }, profile.name) : []), [nanbu, doc, values, siteName, meta?.address, contractor, profile.name]);
  const nanbuWarn = nanbu ? nanbuWarnings(values) : [];
  const contractorMissing = contractorLoaded && !contractor.name;
  const contractorToggle = <button data-testid="forms-contractor-toggle" onClick={() => setShowContractor((v) => !v)}>{showContractor ? '工事店の情報を閉じる' : `🏢 工事店の情報${contractorMissing ? '（未入力）' : ''}`}</button>;
  const contractorUi = showContractor ? (
    <section className="shinsei-forms-group" data-testid="forms-contractor">
      <h3>工事店の情報（この端末に保存。現場ファイルやバックアップには入りません）</h3>
      <div className="shinsei-forms-grid">
        {CONTRACTOR_FIELDS.map((f) => (
          <label key={f.id} className="field">{f.label}
            <input data-testid={`contractor-${f.id}`} value={contractor[f.id] ?? ''} onChange={(e) => setContractor({ ...contractor, [f.id]: e.target.value })} />
          </label>
        ))}
      </div>
      <button className="primary" data-testid="contractor-save" disabled={locked} onClick={saveContractor}>保存</button>
    </section>
  ) : null;
  if (!set) {
    return (
      <div className="shinsei-forms" data-testid="shinsei-forms">
        <p className="est-provisional" data-testid="shinsei-forms-none">「{profile.name}」の申請書の様式はまだ登録していません（今は沖縄市・南風原町・八重瀬町）。申請担当者から様式（Excel / PDF）と記入例が届いたら追加できます。</p>
        <p className="muted small">道路の手続き（道路占用・道路使用許可）は全国共通の様式で作れます。申請者（会社）の欄には工事店の情報が入ります</p>
        <div className="shinsei-forms-actions">{contractorToggle}{kakunin}</div>
        {readingNote}
        {err && <p className="est-provisional" role="alert">{err}</p>}
        {msg && <p className="small muted" data-testid="forms-msg">{msg}</p>}
        {contractorUi}
        <RoadPermitPanel contractor={contractor} siteName={siteName} date={date} locked={!!busy || reading} onBusy={setRoadBusy} />
      </div>
    );
  }
  return (
    <div className="shinsei-forms" data-testid="shinsei-forms">
      <div className="shinsei-forms-actions">
        {nanbu ? <>
          <button className="primary" data-testid="forms-nanbu" disabled={locked || !contractorLoaded} title="チェック表・給水申込書・誓約書・様式第6号・横断面図・竣工検査項目・立面図・製品一覧表を 1 つの PDF に" onClick={() => run('nanbu')}>{busy === 'nanbu' ? '作成中…' : '給水申請書類一式 (PDF)'}</button>
          <button data-testid="forms-products" disabled={locked || !contractorLoaded} onClick={() => run('nanbuProducts')}>{busy === 'nanbuProducts' ? '作成中…' : '製品一覧表 (PDF)'}</button>
          {set.sewer === 'haebaru' && <button className="primary" data-testid="forms-haebaru-sewer" disabled={locked || !contractorLoaded} title="排水設備計画確認申請書（申請書・平面図及び縦断面図・配管立図・見取図）と、実寸の平面図・縦断面図" onClick={() => run('haebaruSewer')}>{busy === 'haebaruSewer' ? '作成中…' : '下水道申請書 (PDF)'}</button>}
        </> : <>
          <button className="primary" data-testid="forms-water" disabled={locked || !contractorLoaded} onClick={() => run('water')}>{busy === 'water' ? '作成中…' : '給水申請書 (Excel)'}</button>
          <button className="primary" data-testid="forms-sewer" disabled={locked || !contractorLoaded} onClick={() => run('sewer')}>{busy === 'sewer' ? '作成中…' : '下水道申請書 (PDF)'}</button>
          <button data-testid="forms-products" disabled={locked || !contractorLoaded} onClick={() => run('products')}>{busy === 'products' ? '作成中…' : '製品一覧表 (PDF)'}</button>
        </>}
        {kakunin}
        {contractorToggle}
      </div>
      {readingNote}
      {err && <p className="est-provisional" role="alert">{err}</p>}
      {msg && <p className="small muted" data-testid="forms-msg">{msg}</p>}
      {contractorMissing && !showContractor && <p className="small warn" data-testid="forms-contractor-missing">⚠ 工事店の情報が未入力です。「工事店の情報」から入れると申請書に入ります（この端末だけに保存）</p>}
      <p className="small muted">申請者の氏名・住所などの入力は現場に保存され、現場ファイルとバックアップにも入ります。工事店の情報はこの端末だけに保存されます</p>
      {contractorUi}
      {blanks.size > 0 && <p className="small warn" data-testid="forms-blank-count">⚠ 印の付いた欄が {blanks.size} 個あります（「⚠ 未入力」＝空欄のまま印刷されます。入れると消えます）</p>}
      {groups.map((g) => (
        <section key={g.name} className="shinsei-forms-group">
          <h3>{g.name}</h3>
          <div className="shinsei-forms-grid">
            {g.fields.map((f) => (
              <label key={f.id} className="field" title={f.hint}>
                {f.label}{f.unverified ? <span className="badge warn" title="実例から取った値です。自治体に確認してください">要確認</span> : null}
                {blanks.has(f.id) ? <span className="badge warn" style={{ alignSelf: 'flex-start' }} data-testid={`blank-${f.id}`} title={blanks.get(f.id)!.reason}><span aria-hidden="true">⚠ </span>{blanks.get(f.id)!.kind === 'reversed' ? '日付が逆（「至」が「自」より前）' : '未入力'}</span> : null}
                {f.kind === 'choice'
                  ? <select data-testid={`app-${f.id}`} data-fb-skip value={values[f.id] ?? ''} onChange={(e) => setValue(f.id, e.target.value)}>
                      <option value="">（未選択）</option>
                      {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  : f.kind === 'multiline'
                  ? <textarea data-testid={`app-${f.id}`} rows={2} value={values[f.id] ?? ''} placeholder={f.hint} onChange={(e) => setValue(f.id, e.target.value)} />
                  : <input data-testid={`app-${f.id}`} type={f.kind === 'date' ? 'date' : f.kind === 'number' ? 'number' : 'text'} inputMode={f.kind === 'number' ? 'numeric' : undefined} value={values[f.id] ?? ''} placeholder={f.hint} onChange={(e) => setValue(f.id, e.target.value)} />}
              </label>
            ))}
          </div>
        </section>
      ))}
      {nanbuWarn.length > 0 && <div className="est-provisional" data-testid="forms-nanbu-warn">{nanbuWarn.map((w, i) => <p key={i}>⚠ {w}</p>)}</div>}
      {nanbu && <ProductMakers values={values} setValue={setValue} />}
      {nanbu && (
        <section className="shinsei-forms-group" data-testid="forms-drill">
          <h3>穿孔時の確認（チェック表の 2 枚目を図面と入力から自動で判定）<span className="small muted">　⚠ {drill.filter((d) => d.status === 'warn').length} 件</span></h3>
          <ul className="shinsei-drill">
            {drill.map((d, i) => (
              <li key={i} className={d.status}>
                <span className="drill-mark" aria-label={d.status === 'ok' ? '大丈夫' : d.status === 'warn' ? '要確認' : '目で確認'}>{d.status === 'ok' ? '✓' : d.status === 'warn' ? '⚠' : '□'}</span> {d.label}{d.note ? <span className="muted small">　{d.note}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="shinsei-forms-group">
        <h3>提出書類のチェックリスト（{nanbu ? '給水装置工事申請書類チェック表' : '給水の申請チェックシート'}より）<span className="small muted" data-testid="forms-checklist-count">　{set.checklist.filter((c) => checked(c.label)).length}/{set.checklist.length} 済み（工事に保存）</span></h3>
        <ul className="shinsei-checklist" data-testid="forms-checklist">
          {set.checklist.map((c, i) => (
            <li key={i}>
              <label><input type="checkbox" checked={checked(c.label)} onChange={(e) => setChecked(c.label, e.target.checked)} /> {c.label}{c.app ? <span className="badge ok" title="このアプリで作れます">アプリ</span> : null}{c.note ? <span className="muted small">　{c.note}</span> : null}</label>
            </li>
          ))}
        </ul>
      </section>
      <RoadPermitPanel contractor={contractor} siteName={siteName} date={date} locked={!!busy || reading} onBusy={setRoadBusy} />
    </div>
  );
}
