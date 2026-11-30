// @vitest-environment jsdom
/**
 * 「確認申請書から入れる」の読み込み中は、ほかの保存・出力を押せない（2026-11-30）。
 * 読み込み（PDF の文字の読み取り）は非同期で、その間に「保存」や書類の出力を押すと
 * ・読み込みの知らせが後から「保存しました」を上書きする
 * ・出力した書類に、読み込んだ値が入らない
 * ため、読み込みが終わるまで待ってもらう。逆に、書類の作成中は読み込みを始めない。
 */
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDoc, useStore } from '../state/store';
import { ShinseiScreen } from './ShinseiScreen';
import { KakuninImport } from './KakuninImport';

let release: ((lines: string[]) => void) | null = null;
let fail: ((e: Error) => void) | null = null;
vi.mock('../import/pdfText', () => ({
  pdfTextLines: () => new Promise<string[]>((res, rej) => { release = res; fail = rej; }),
}));

const s = () => useStore.getState();
const pick = () => fireEvent.change(screen.getByTestId('forms-kakunin-file'), { target: { files: [{ arrayBuffer: async () => new ArrayBuffer(0) }] } });
const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled;

async function openForms(profileId: string) {
  s().newDoc(emptyDoc(), { id: 'p', name: 'テスト工事', address: '沖縄市美里5-28-2', createdAt: 1 });
  s().updateSite({ municipalityProfileId: profileId });
  render(<ShinseiScreen onClose={() => {}} />);
  await screen.findByTestId('shinsei-outlet');
  fireEvent.click(screen.getByTestId('shinsei-kind-forms'));
  await screen.findByTestId('shinsei-forms');
  await waitFor(() => expect(disabled('forms-products')).toBe(false));
}

describe('確認申請書の読み込み中は、保存・出力を押せない', () => {
  beforeEach(() => { release = null; fail = null; });
  afterEach(() => cleanup());

  it('沖縄市: 読み込み中は出力・工事店の保存が押せず、理由が出る。終わると押せて、知らせは読み込みの結果', async () => {
    await openForms('okinawa-city');
    fireEvent.click(screen.getByTestId('forms-contractor-toggle'));
    pick();
    await waitFor(() => expect(release).not.toBeNull());
    for (const id of ['forms-water', 'forms-sewer', 'forms-products', 'contractor-save']) expect(disabled(id)).toBe(true);
    expect(screen.getByTestId('forms-kakunin-wait').textContent).toContain('読み込みが終わるまで');
    await act(async () => { release!(['確認申請書', '建築主 氏名 テスト 太郎']); });
    await waitFor(() => expect(disabled('contractor-save')).toBe(false));
    for (const id of ['forms-water', 'forms-sewer', 'forms-products']) expect(disabled(id)).toBe(false);
    expect(screen.queryByTestId('forms-kakunin-wait')).toBeNull();
    const shown = (screen.queryByTestId('forms-msg')?.textContent ?? '') + (screen.queryByRole('alert')?.textContent ?? '');
    expect(shown).toMatch(/確認申請書|項目/);
  });

  it('南風原町: 読み込み中は書類一式・下水道申請書も押せず、読めない PDF の知らせが出る', async () => {
    await openForms('haebaru');
    pick();
    await waitFor(() => expect(release).not.toBeNull());
    for (const id of ['forms-nanbu', 'forms-products', 'forms-haebaru-sewer']) expect(disabled(id)).toBe(true);
    await act(async () => { release!([]); });
    await waitFor(() => expect(disabled('forms-nanbu')).toBe(false));
    expect(screen.getByRole('alert').textContent).toContain('文字が入っていない');
  });

  it('読み込みに失敗しても、保存・出力は押せる状態に戻り、知らせが出る', async () => {
    await openForms('okinawa-city');
    pick();
    await waitFor(() => expect(fail).not.toBeNull());
    expect(disabled('forms-water')).toBe(true);
    await act(async () => { fail!(new Error('壊れた PDF')); });
    await waitFor(() => expect(disabled('forms-water')).toBe(false));
    expect(screen.getByRole('alert').textContent).toContain('読み込めませんでした');
    expect(screen.queryByTestId('forms-kakunin-wait')).toBeNull();
  });

  it('書類の作成中に選ばれた PDF は読まず、理由を知らせる（黙って無視しない）', () => {
    const onMessage = vi.fn();
    const onBusy = vi.fn();
    render(<KakuninImport onMessage={onMessage} onBusy={onBusy} disabled />);
    expect(disabled('forms-kakunin')).toBe(true);
    pick();
    expect(onMessage).toHaveBeenCalledWith(expect.stringContaining('作っている間は読み込めません'), true);
    expect(onBusy).not.toHaveBeenCalled();
    expect(release).toBeNull();
  });
});
