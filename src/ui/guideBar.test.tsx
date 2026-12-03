// @vitest-environment jsdom
/** 作業手順ガイド: 申請の手順への切り替えと、各工程のボタン */
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDoc, useStore } from '../state/store';
import { GuideBar, nextLeftover, shinseiCtx } from './GuideBar';
import { usePrefs } from './prefs';
import { portKey, unconnectedPorts } from './inspection';
import { createBuildingFromDims } from '../model/building';
import { emptyNetwork } from '../model/network';
import { placeFixture } from '../model/fixtures';

const s = () => useStore.getState();
const step = () => screen.getByTestId('guide-current').getAttribute('data-step');

describe('作業手順ガイド: 申請の手順', () => {
  beforeEach(() => { usePrefs.getState().setGuideHidden(false); usePrefs.getState().setGuideMode('estimate'); });
  afterEach(() => cleanup());

  it('一覧から「申請の手順」に切り替えると 5 工程になり、選んだ手順は覚えておく。見積の手順にも戻せる', () => {
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト', createdAt: 1 });
    render(<GuideBar onEstimate={() => {}} onPlan={() => {}} onShinsei={() => {}} />);
    expect(step()).toBe('layout');
    fireEvent.click(screen.getByTestId('guide-toggle'));
    fireEvent.click(screen.getByTestId('guide-mode-shinsei'));
    expect(usePrefs.getState().guideMode).toBe('shinsei');
    expect(step()).toBe('sDrawing');
    expect(screen.getByTestId('guide-current').textContent).toContain('1/5');
    fireEvent.click(screen.getByTestId('guide-toggle'));
    expect(screen.getAllByTestId(/^guide-step-s/)).toHaveLength(5);
    fireEvent.click(screen.getByTestId('guide-mode-estimate'));
    expect(step()).toBe('layout');
  });

  it('器具を置いた工事: 「自動でつなぐ」のボタンでまとめてつなぎ、次は「確認の質問」→ ボタンで書類の一覧を開く', async () => {
    usePrefs.getState().setGuideMode('shinsei');
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    s().newDoc({ building: b, network: emptyNetwork(), fixtures: {}, site: { municipalityProfileId: 'haebaru' } }, { id: 'p', name: 'テスト', createdAt: 1 });
    const fl = b.floors[0].id;
    let d = placeFixture(s().doc, fl, 'toilet', { x: 2000, y: 2000 }).doc;
    d = placeFixture(d, fl, 'publicSewage', { x: -3000, y: 2000 }).doc;
    useStore.setState({ doc: d });
    const onShinsei = vi.fn();
    render(<GuideBar onEstimate={() => {}} onPlan={() => {}} onShinsei={onShinsei} />);
    expect(step()).toBe('sConnect');
    expect(screen.getByTestId('guide-do').textContent).toContain('自動でつなぐ');
    fireEvent.click(screen.getByTestId('guide-do'));
    await waitFor(() => expect(Object.keys(s().doc.network.segments).length).toBeGreaterThan(0));
    await waitFor(() => expect(step()).toBe('sQuestions'));
    // まとめてつないだ後の残りを、この工事の分として覚えている（残りが無ければ空）
    expect(usePrefs.getState().connectLeft.p?.ports).toEqual(unconnectedPorts(s().doc).map(portKey));
    fireEvent.click(screen.getByTestId('guide-do'));
    expect(onShinsei).toHaveBeenCalled();
  });

  it('器具が無いうちに「自動でつなぐ」を押しても、つながずに器具を置く道具へ案内する。済んだ後に押しても、つなぎ直さない', async () => {
    usePrefs.getState().setGuideMode('shinsei');
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト', createdAt: 1 });
    render(<GuideBar onEstimate={() => {}} onPlan={() => {}} onShinsei={() => {}} />);
    fireEvent.click(screen.getByTestId('guide-toggle'));
    fireEvent.click(screen.getByTestId('guide-step-sConnect'));
    expect(s().tool).toBe('fixture');
    expect(s().notice).toContain('先に器具');
    const rev = s().revision;
    await new Promise((r) => setTimeout(r, 60));
    expect(s().revision).toBe(rev);
  });

  it('数え方: 自治体が未選択なら質問は済みにしない。南風原町を選ぶと、答えていない質問を数える', () => {
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト', createdAt: 1 });
    expect(shinseiCtx(s().doc, s().meta, []).municipality).toBe(false);
    s().updateSite({ municipalityProfileId: 'haebaru' });
    const c = shinseiCtx(s().doc, s().meta, []);
    expect(c.municipality).toBe(true);
    expect(c.openQuestions).toBeGreaterThan(0);
    s().updateSite({ application: { ...(s().doc.site?.application ?? {}), workKind: '新設' } });
    expect(shinseiCtx(s().doc, s().meta, []).openQuestions).toBe(c.openQuestions - 1);
  });

  it('数え方: 答えた後に公共ますを置くと、聞き直す質問を 1 件として数える（書類センターと同じ）', () => {
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト', createdAt: 1 });
    s().updateSite({ municipalityProfileId: 'haebaru', application: { sewerConnection: 'ます設置(新規)' }, confirmBasis: { sewerConnection: 'ます設置(新規)' } });
    const before = shinseiCtx(s().doc, s().meta, []).openQuestions;
    const d = s().doc;
    useStore.setState({ doc: placeFixture(d, d.building.floors[0]?.id ?? '', 'publicSewage', { x: 0, y: 0 }).doc });
    expect(shinseiCtx(s().doc, s().meta, []).openQuestions).toBe(before + 1);
  });

  it('自動でつないでも口が残ったら「残りの口へ」で 1 か所ずつ見せ（押すたびに次へ）、「つながず次へ」で質問へ。新しく残った口が出たら戻る', () => {
    usePrefs.getState().setGuideMode('shinsei');
    usePrefs.setState({ connectSkip: {} });
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    s().newDoc({ building: b, network: emptyNetwork(), fixtures: {}, site: { municipalityProfileId: 'haebaru' } }, { id: 'p', name: 'テスト', createdAt: 1 });
    const fl = b.floors[0].id;
    const a = placeFixture(s().doc, fl, 'toilet', { x: 2000, y: 2000 });
    const c = placeFixture(a.doc, fl, 'washbasin', { x: 5000, y: 2000 });
    useStore.setState({ doc: c.doc });
    s().setDrawAttrs({ system: 'sewage', diameter: 100 });
    s().drawPolyline([{ x: 500, y: 500, z: -300 }, { x: 1500, y: 500, z: -300 }]);
    usePrefs.setState({ connectLeft: {} });
    const onPlan = vi.fn();
    render(<GuideBar onEstimate={() => {}} onPlan={onPlan} onShinsei={() => {}} />);
    // 手で描いた配管だけ（まだまとめてつないでいない）なら「自動でつなぐ」のまま。「つながず次へ」も出さない
    expect(screen.getByTestId('guide-do').textContent).toContain('自動でつなぐ');
    expect(screen.queryByTestId('guide-skip')).toBeNull();
    // 自動でつないだ後にも残った口として覚えたら「残りの口へ」
    act(() => { usePrefs.getState().setConnectLeft('p', { ports: unconnectedPorts(s().doc).map(portKey), segs: Object.keys(s().doc.network.segments) }); });
    expect(step()).toBe('sConnect');
    expect(screen.getByTestId('guide-do').textContent).toContain('残りの口へ');
    fireEvent.click(screen.getByTestId('guide-do'));
    expect(onPlan).toHaveBeenCalled();
    expect(s().tool).toBe('pipe');
    expect(s().notice).toContain('つながっていません');
    const first = s().selection;
    expect(first?.kind).toBe('fixture');
    expect(s().planFocus).not.toBeNull();
    // 押すたびに次の口（別の器具の口も回る）
    const seen = new Set([first!.id]);
    for (let i = 0; i < 6; i++) { fireEvent.click(screen.getByTestId('guide-do')); seen.add(s().selection!.id); }
    expect(seen).toEqual(new Set([a.fixtureId, c.fixtureId]));
    // つながず次へ
    fireEvent.click(screen.getByTestId('guide-skip'));
    expect(step()).toBe('sQuestions');
    expect(screen.queryByTestId('guide-skip')).toBeNull();
    // 別の工事には効かない
    expect(shinseiCtx(s().doc, { ...s().meta!, id: 'other' }, []).connectSkipped).toBe(false);
    // 新しい器具を置いて口が残ったら、また「自動でつなぐ」の工程へ
    act(() => { useStore.setState({ doc: placeFixture(s().doc, fl, 'kitchen', { x: 6000, y: 4000 }).doc }); });
    expect(step()).toBe('sConnect');
  });

  it('自動でつないだ配管を「元に戻す」で消したら、「残りの口へ」ではなく「自動でつなぐ」に戻る', () => {
    usePrefs.getState().setGuideMode('shinsei');
    usePrefs.setState({ connectSkip: {}, connectLeft: {} });
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    s().newDoc({ building: b, network: emptyNetwork(), fixtures: {}, site: { municipalityProfileId: 'haebaru' } }, { id: 'p', name: 'テスト', createdAt: 1 });
    useStore.setState({ doc: placeFixture(s().doc, b.floors[0].id, 'washbasin', { x: 5000, y: 2000 }).doc });
    s().setDrawAttrs({ system: 'sewage', diameter: 100 });
    s().drawPolyline([{ x: 500, y: 500, z: -300 }, { x: 1500, y: 500, z: -300 }]);
    const hand = Object.keys(s().doc.network.segments);
    s().drawPolyline([{ x: 500, y: 2500, z: -300 }, { x: 1500, y: 2500, z: -300 }]); // 自動でつないだ配管のかわり
    const auto = Object.keys(s().doc.network.segments).filter((id) => !hand.includes(id));
    render(<GuideBar onEstimate={() => {}} onPlan={() => {}} onShinsei={() => {}} />);
    act(() => { usePrefs.getState().setConnectLeft('p', { ports: unconnectedPorts(s().doc).map(portKey), segs: auto }); });
    expect(screen.getByTestId('guide-do').textContent).toContain('残りの口へ');
    act(() => { s().undo(); });
    expect(screen.getByTestId('guide-do').textContent).toContain('自動でつなぐ');
    expect(screen.queryByTestId('guide-skip')).toBeNull();
  });

  it('覚えておく工事は新しい方から 50 件まで（端末に残り続けないように）', () => {
    usePrefs.setState({ connectSkip: {} });
    for (let i = 0; i < 60; i++) usePrefs.getState().setConnectSkip(`p${i}`, ['a:b']);
    expect(Object.keys(usePrefs.getState().connectSkip)).toEqual(Array.from({ length: 50 }, (_, i) => `p${i + 10}`));
    usePrefs.getState().setConnectSkip('p10', ['a:b']); // 使い直した工事（いちばん古い）は新しい方へ
    usePrefs.getState().setConnectSkip('p60', ['a:b']);
    const keys = Object.keys(usePrefs.getState().connectSkip);
    expect(keys).toHaveLength(50);
    expect(keys).toContain('p10');
    expect(keys).toContain('p60');
    expect(keys).not.toContain('p11');
  });
});

describe('nextLeftover: 「残りの口へ」で次に見せる口', () => {
  const o = (...ks: string[]) => ks.map((k) => ({ key: k }));
  it('前に見せた口の次。最後なら最初へ戻る', () => {
    expect(nextLeftover(o('a', 'b', 'c'), undefined)?.key).toBe('a');
    expect(nextLeftover(o('a', 'b', 'c'), 'a')?.key).toBe('b');
    expect(nextLeftover(o('a', 'b', 'c'), 'c')?.key).toBe('a');
  });
  it('前に見せた口をつないだら、残りの最初から（飛ばさない）', () => {
    expect(nextLeftover(o('b', 'c'), 'a')?.key).toBe('b');
  });
  it('残りが無ければ null', () => { expect(nextLeftover([], 'a')).toBeNull(); });
});
