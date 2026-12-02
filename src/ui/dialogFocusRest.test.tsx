// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyDoc, useStore } from '../state/store';
import { SiteImportDialog } from './SiteImportDialog';
import { ElevationDialog } from './ElevationDialog';
import { WallPhotoDialog } from './WallPhotoDialog';
import { ElevPhotoDialog } from './ElevationView';

const s = () => useStore.getState();

/** 開くボタン → 窓（閉じるボタンは窓の中の「閉じる」/「キャンセル」） */
function Host({ dialog }: { dialog: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button data-testid="opener" onClick={() => setOpen(true)}>開く</button>
      {open && dialog(() => setOpen(false))}
    </div>
  );
}

function openAndCheck(testid: string, label: RegExp) {
  const opener = screen.getByTestId('opener');
  opener.focus();
  fireEvent.click(opener);
  const box = screen.getByTestId(testid);
  const dlg = screen.getByRole('dialog', { name: label });
  expect(dlg.contains(box)).toBe(true);
  expect(dlg.getAttribute('aria-modal')).toBe('true');
  expect(dlg.contains(document.activeElement)).toBe(true);
  return dlg;
}

describe('残りの窓も、開いたらフォーカスを中へ・閉じたら元のボタンへ', () => {
  afterEach(cleanup);

  it('航空写真・建物外形の取り込み', () => {
    render(<Host dialog={(c) => <SiteImportDialog onClose={c} />} />);
    const dlg = openAndCheck('site-dialog', /航空写真/);
    fireEvent.click(within(dlg).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByTestId('site-dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('opener'));
  });

  it('立面図で配管を描く', () => {
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト工事', createdAt: 1 });
    render(<Host dialog={(c) => <ElevationDialog wallId={null} onClose={c} />} />);
    openAndCheck('elev-dialog', /立面図で配管を描く/);
    // 窓そのものから Shift+Tab → 窓の中の最後のボタンへ（後ろの図面へ出ない）
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    const btns = screen.getByTestId('elev-dialog').querySelectorAll('button:not([disabled])');
    expect(document.activeElement).toBe(btns[btns.length - 1]);
  });

  it('写真から窓・ドア', () => {
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト工事', createdAt: 1 });
    s().addWall({ x: 0, y: 0 }, { x: 5000, y: 0 });
    const wallId = Object.keys(s().doc.building.walls)[0];
    render(<Host dialog={(c) => <WallPhotoDialog wallId={wallId} onClose={c} />} />);
    openAndCheck('wall-photo-dialog', /写真から窓・ドア/);
  });

  it('外壁の写真', () => {
    render(<Host dialog={(c) => <ElevPhotoDialog title="外壁の写真（1000×2000mm）" onClose={c}><button onClick={c}>閉じる</button></ElevPhotoDialog>} />);
    const dlg = openAndCheck('elev-photo-dialog', /外壁の写真を敷く/);
    expect(within(dlg).getByRole('heading').textContent).toBe('外壁の写真（1000×2000mm）');
    fireEvent.click(dlg.querySelector('button')!);
    expect(document.activeElement).toBe(screen.getByTestId('opener'));
  });

  it('4 つの窓とも Escape で閉じ、開く前のボタンへ戻る', () => {
    s().newDoc(emptyDoc(), { id: 'p', name: 'テスト工事', createdAt: 1 });
    s().addWall({ x: 0, y: 0 }, { x: 5000, y: 0 });
    const wallId = Object.keys(s().doc.building.walls)[0];
    const cases: [string, (c: () => void) => ReactNode][] = [
      ['site-dialog', (c) => <SiteImportDialog onClose={c} />],
      ['elev-dialog', (c) => <ElevationDialog wallId={null} onClose={c} />],
      ['wall-photo-dialog', (c) => <WallPhotoDialog wallId={wallId} onClose={c} />],
      ['elev-photo-dialog', (c) => <ElevPhotoDialog title="外壁の写真" onClose={c}><button onClick={c}>閉じる</button></ElevPhotoDialog>],
    ];
    for (const [id, dialog] of cases) {
      render(<Host dialog={dialog} />);
      const opener = screen.getByTestId('opener');
      opener.focus(); fireEvent.click(opener);
      expect(screen.getByTestId(id)).toBeTruthy();
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByTestId(id), id).toBeNull();
      expect(document.activeElement, id).toBe(opener);
      cleanup();
    }
  });

  it('航空写真の検索・取り込みの最中は Escape で閉じない', async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
    try {
      render(<Host dialog={(c) => <SiteImportDialog onClose={c} />} />);
      fireEvent.click(screen.getByTestId('opener'));
      fireEvent.change(screen.getByTestId('site-q'), { target: { value: '那覇市' } });
      fireEvent.click(screen.getByTestId('site-search'));
      await screen.findByText(/中…/);
      const dlg = screen.getByRole('dialog', { name: /航空写真/ });
      dlg.focus();
      fireEvent.keyDown(dlg, { key: 'Escape' });
      expect(screen.queryByTestId('site-dialog')).not.toBeNull();
    } finally { globalThis.fetch = orig; }
  });
});
