// @vitest-environment jsdom
/**
 * 見積書の欄（見積番号・有効期限・支払条件・登録番号・印の欄）と、前の現場の発行者・条件を入れるボタン。
 * 器具・ますの単価（見積に入れる／入れない）。
 */
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyDoc, useStore } from '../state/store';
import { usePrefs } from './prefs';
import { EstimateScreen } from './EstimateScreen';
import { placeFixture } from '../model/fixtures';

const s = () => useStore.getState();
const est = () => s().doc.estimate!;
const commit = (testId: string, value: string) => {
  const el = screen.getByTestId(testId) as HTMLInputElement;
  fireEvent.change(el, { target: { value } });
  fireEvent.blur(el);
};
function newSite(id = 'p') {
  const d = emptyDoc();
  const doc = placeFixture(d, d.building.floors[0].id, 'toilet', { x: 1000, y: 1000 }).doc;
  s().newDoc(doc, { id, name: 'テスト', createdAt: 1 });
}

const reset = () => { localStorage.clear(); usePrefs.setState({ lastIssuer: null }); };

describe('見積書の欄', () => {
  beforeEach(() => { reset(); newSite(); });
  afterEach(() => cleanup());

  it('見積番号・有効期限・支払条件・登録番号・印の欄を入れると工事に保存される', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    commit('q-quote-no', 'Q-2026-012');
    commit('q-validity', '発行日から30日');
    commit('q-payment', '完了後 月末締め翌月末払い');
    commit('q-reg-no', 'T1234567890123');
    fireEvent.click(screen.getByTestId('q-seal'));
    expect(est()).toMatchObject({ quoteNo: 'Q-2026-012', validity: '発行日から30日', payment: '完了後 月末締め翌月末払い', regNo: 'T1234567890123', seal: true });
  });

  it('登録番号は全角・空白・ハイフンをそろえて保存し、T＋13桁でなければ知らせる', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    commit('q-reg-no', 'ｔ１２３４-５６７８ ９０１２３');
    expect(est().regNo).toBe('T1234567890123');
    expect(screen.queryByTestId('q-reg-no-warn')).toBeNull();
    commit('q-reg-no', 'T12345');
    expect(screen.getByTestId('q-reg-no-warn').textContent).toContain('T＋13桁');
  });

  it('次の現場では「前の現場と同じ発行者・条件を入れる」で、発行者・登録番号・支払条件・有効期限・印の欄が入る（見積番号・宛名は入れない）', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    commit('q-client', '沖縄 太郎');
    commit('q-quote-no', 'Q-1');
    commit('q-issuer', '○○設備\n那覇市');
    commit('q-reg-no', 'T1234567890123');
    commit('q-payment', '現金');
    commit('q-validity', '30日');
    fireEvent.click(screen.getByTestId('q-seal'));
    expect(screen.queryByTestId('q-use-last')).toBeNull(); // 入っている現場には出さない
    cleanup();
    newSite('p2');
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    fireEvent.click(screen.getByTestId('q-use-last'));
    expect(est()).toMatchObject({ issuer: '○○設備\n那覇市', regNo: 'T1234567890123', payment: '現金', validity: '30日', seal: true });
    expect(est().quoteNo ?? '').toBe('');
    expect(est().client ?? '').toBe('');
    expect(screen.queryByTestId('q-use-last')).toBeNull();
  });
});

describe('前の現場の発行者・条件（レビューの指摘）', () => {
  beforeEach(() => { reset(); newSite(); });
  afterEach(() => cleanup());

  it('覚えたものが無ければボタンを出さない', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    expect(screen.queryByTestId('q-use-last')).toBeNull();
  });

  it('次の現場で支払条件だけ先に入れても、覚えた発行者・登録番号は消えない', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    commit('q-issuer', '○○設備');
    commit('q-reg-no', 'T1234567890123');
    cleanup();
    newSite('p2');
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    commit('q-payment', '現金');
    expect(usePrefs.getState().lastIssuer).toMatchObject({ issuer: '○○設備', regNo: 'T1234567890123', payment: '現金' });
  });

  it('「覚えた内容を消す」で端末から消える', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    commit('q-issuer', '○○設備');
    cleanup();
    newSite('p2');
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    fireEvent.click(screen.getByTestId('q-forget-last'));
    expect(usePrefs.getState().lastIssuer).toBeNull();
    expect(localStorage.getItem('pipecraft3d.lastIssuer')).toBeNull();
    expect(screen.queryByTestId('q-use-last')).toBeNull();
  });
});

describe('見積の注意（レビューの指摘）', () => {
  beforeEach(() => { reset(); newSite(); });
  afterEach(() => cleanup());

  it('単価の入っていない品目があれば、見積タブで「器具・ますは載りません」と知らせる。単価の行に「未登録」', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="quote" />);
    expect(screen.getByTestId('q-noprice').textContent).toContain('器具・ますは載りません');
    cleanup();
    s().setPrice('fix|toilet', { material: 0, labor: 0 });
    render(<EstimateScreen onClose={() => {}} initialTab="price" />);
    expect(document.querySelector('[data-key="fix|toilet"]')!.textContent).toContain('未登録');
  });
});

describe('器具・ますの単価', () => {
  beforeEach(() => { reset(); newSite(); });
  afterEach(() => cleanup());

  it('単価タブに器具の行があり、「見積に入れる」を外すと行が消える', () => {
    render(<EstimateScreen onClose={() => {}} initialTab="price" />);
    expect(document.querySelector('[data-key="fix|toilet"]')).not.toBeNull();
    fireEvent.click(screen.getByTestId('equipment-enabled'));
    expect(est().equipment).toEqual({ enabled: false });
    expect(document.querySelector('[data-key="fix|toilet"]')).toBeNull();
  });
});
