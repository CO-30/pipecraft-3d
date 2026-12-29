// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyDoc, useStore } from '../state/store';
import { SitePanel } from './SitePanel';

const s = () => useStore.getState();

describe('敷地の「北の向き」（申請の平面図の方位記号）', () => {
  afterEach(() => cleanup());

  for (const withLot of [false, true]) {
    it(`8 方向から選べ、角度でも入れられる。「未設定」に戻せる（${withLot ? '敷地境界あり' : '敷地境界なし'}）`, () => {
      s().newDoc(emptyDoc(), { id: 'p', name: 'テスト工事', createdAt: 1 });
      if (withLot) s().setSiteBoundary([{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 5000 }]);
      render(<SitePanel />);
      expect(screen.getByTestId('site-north-none')).toBeTruthy();
      fireEvent.change(screen.getByTestId('site-north'), { target: { value: '90' } });
      expect(s().doc.site?.north).toBe(90);
      expect(screen.queryByTestId('site-north-none')).toBeNull();
      const deg = screen.getByTestId('site-north-deg') as HTMLInputElement;
      expect(deg.value).toBe('90');
      fireEvent.change(deg, { target: { value: '375' } });
      fireEvent.blur(deg);
      expect(s().doc.site?.north).toBe(15);
      expect(deg.value).toBe('15');
      fireEvent.change(deg, { target: { value: '15.4' } });
      fireEvent.blur(deg);
      expect(deg.value).toBe('15');
      expect((screen.getByTestId('site-north') as HTMLSelectElement).value).toBe('other');
      fireEvent.change(screen.getByTestId('site-north'), { target: { value: '' } });
      expect(s().doc.site?.north).toBeUndefined();
      // 元に戻すで角度に戻る
      s().undo();
      expect(s().doc.site?.north).toBe(15);
    });
  }
});

describe('取出し（分水栓）の入力', () => {
  afterEach(() => cleanup());

  const lot = () => {
    s().setSiteBoundary([{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }]);
    s().setSiteRoad(0, { width: 5000 });
  };

  it('道路・量水器が揃うと欄が出て、配水管（管種・径）・引込の管種の手直しが保存される。既定値に戻すと手直しが消える', async () => {
    const { headerHouse } = await import('../export/testWaterHouse');
    s().newDoc(headerHouse(), { id: 'p2', name: 'テスト工事', createdAt: 1 });
    s().updateSite({ municipalityProfileId: 'uruma' }); // 標準の値を決めていない自治体（φ50・HI）
    lot();
    render(<SitePanel />);
    const mat = screen.getByTestId('intake-main-material') as HTMLInputElement;
    fireEvent.change(mat, { target: { value: 'DIP' } });
    fireEvent.blur(mat);
    expect(s().doc.site?.waterIntake?.main).toEqual({ material: 'DIP', diameter: 50 });
    const dia = screen.getByTestId('intake-main-diameter') as HTMLInputElement;
    fireEvent.change(dia, { target: { value: '75' } });
    fireEvent.blur(dia);
    expect(s().doc.site?.waterIntake?.main).toEqual({ material: 'DIP', diameter: 75 });
    fireEvent.change(screen.getByTestId('intake-service'), { target: { value: 'SUS' } });
    expect(s().doc.site?.waterIntake?.service).toEqual({ material: 'SUS' });
    // 既定値（HIVP・50・HI）に戻すと waterIntake が空になる
    fireEvent.change(mat, { target: { value: 'HIVP' } });
    fireEvent.blur(mat);
    fireEvent.change(dia, { target: { value: '50' } });
    fireEvent.blur(dia);
    fireEvent.change(screen.getByTestId('intake-service'), { target: { value: 'HI' } });
    expect(s().doc.site?.waterIntake?.main).toBeUndefined();
    expect(s().doc.site?.waterIntake?.service).toBeUndefined();
    // 元に戻すが効く
    s().undo();
    expect(s().doc.site?.waterIntake?.service).toEqual({ material: 'SUS' });
  });

  it('描けないときは理由を出す（量水器なし／幅員なし）', async () => {
    const { headerHouse } = await import('../export/testWaterHouse');
    s().newDoc(emptyDoc(), { id: 'p3', name: 'テスト工事', createdAt: 1 });
    render(<SitePanel />);
    expect(screen.getByTestId('intake-reason').textContent).toContain('量水器');
    cleanup();
    s().newDoc(headerHouse(), { id: 'p4', name: 'テスト工事', createdAt: 1 });
    s().setSiteBoundary([{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }]);
    s().setSiteRoad(0, {});
    render(<SitePanel />);
    expect(screen.getByTestId('intake-reason').textContent).toContain('幅員');
  });
});

describe('取出しの欄の入力の弾き方（独立レビュー M-5）', () => {
  afterEach(() => cleanup());
  it('径に不正な値（abc・0）を入れて blur すると、欄が元の値に戻る', async () => {
    const { headerHouse } = await import('../export/testWaterHouse');
    s().newDoc(headerHouse(), { id: 'p5', name: 'テスト工事', createdAt: 1 });
    s().setSiteBoundary([{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }]);
    s().setSiteRoad(0, { width: 5000 });
    render(<SitePanel />);
    const dia = screen.getByTestId('intake-main-diameter') as HTMLInputElement;
    fireEvent.change(dia, { target: { value: '0' } });
    fireEvent.blur(dia);
    expect(dia.value).toBe('75');
    expect(s().doc.site?.waterIntake?.main).toBeUndefined();
  });
});

describe('取出しの標準の値（自治体）と配水管の位置', () => {
  afterEach(() => cleanup());
  const open = async (id: string) => {
    const { headerHouse } = await import('../export/testWaterHouse');
    s().newDoc(headerHouse(), { id: 'p6', name: 'テスト工事', createdAt: 1 });
    s().setSiteBoundary([{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }]);
    s().setSiteRoad(0, { width: 6000 });
    s().updateSite({ municipalityProfileId: id });
    render(<SitePanel />);
  };
  const put = (id: string, value: string) => { const el = screen.getByTestId(id); fireEvent.change(el, { target: { value } }); fireEvent.blur(el); };

  it('八重瀬町は φ75・PE が初めから入り、確かめるよう案内する。φ50・HI に直すと保存される', async () => {
    await open('yaese');
    expect((screen.getByTestId('intake-main-diameter') as HTMLInputElement).value).toBe('75');
    expect((screen.getByTestId('intake-service') as HTMLSelectElement).value).toBe('PE');
    expect(screen.getByTestId('intake-default-note').textContent).toContain('確かめ');
    put('intake-main-diameter', '50');
    expect(s().doc.site?.waterIntake?.main).toEqual({ material: 'HIVP', diameter: 50 });
    fireEvent.change(screen.getByTestId('intake-service'), { target: { value: 'HI' } });
    expect(s().doc.site?.waterIntake?.service).toEqual({ material: 'HI' });
    put('intake-main-diameter', '75');
    fireEvent.change(screen.getByTestId('intake-service'), { target: { value: 'PE' } });
    expect(s().doc.site?.waterIntake).toBeUndefined();
  });

  it('道路境界から配水管までの距離を入れられ、空にすると自動に戻る', async () => {
    await open('uruma');
    expect(screen.queryByTestId('intake-default-note')).toBeNull();
    put('intake-main-offset', '1000');
    expect(s().doc.site?.waterIntake).toEqual({ mainOffset: 1000 });
    put('intake-main-offset', '0');
    expect(s().doc.site?.waterIntake).toEqual({ mainOffset: 1000 });
    put('intake-main-offset', '');
    expect(s().doc.site?.waterIntake).toBeUndefined();
  });
});
