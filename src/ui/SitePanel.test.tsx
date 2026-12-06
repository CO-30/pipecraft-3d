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
