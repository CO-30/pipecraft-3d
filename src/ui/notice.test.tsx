// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../state/store';
import { Notice, isLongNotice } from './Notice';

const LONG = '器具の真下に配管を 6 本落としました。排水 3 本を床下から外の汚水マスへ出しました（マスを新しく 2 個）。給水 4 本・お湯 2 本をつなぎました。元に戻す 1 回で全部戻せます。3D で確かめて、合わない所は直してください';

describe('お知らせ（長い文はスマホで 2 行だけ見せ「詳しく」で開く）', () => {
  beforeEach(() => { vi.useFakeTimers(); useStore.setState({ notice: null }); });
  afterEach(() => { cleanup(); vi.useRealTimers(); useStore.setState({ notice: null }); });

  it('60 文字を超える文だけを長い文とみなす', () => {
    expect(isLongNotice('器具を置きました')).toBe(false);
    expect(isLongNotice('あ'.repeat(60))).toBe(false);
    expect(isLongNotice('あ'.repeat(61))).toBe(true);
  });

  it('短い文には「詳しく」を出さない', () => {
    act(() => useStore.setState({ notice: '洗面台を置きました' }));
    render(<Notice />);
    expect(screen.getByTestId('notice').textContent).toContain('洗面台を置きました');
    expect(screen.queryByTestId('notice-more')).toBeNull();
  });

  it('長い文は全文を残したまま閉じた形で出し、「詳しく」で開く', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    const n = screen.getByTestId('notice');
    expect(n.textContent).toContain('合わない所は直してください');
    expect(n.classList.contains('open')).toBe(false);
    const more = screen.getByTestId('notice-more');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.textContent).toContain('詳しく');
    fireEvent.click(more);
    expect(n.classList.contains('open')).toBe(true);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.textContent).toContain('たたむ');
  });

  it('開いて読んでいる間は自動で消えず、たたむとまた消える', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    fireEvent.click(screen.getByTestId('notice-more'));
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(useStore.getState().notice).toBe(LONG);
    fireEvent.click(screen.getByTestId('notice-more'));
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(useStore.getState().notice).toBeNull();
  });

  it('開いている間に新しいお知らせが来たら閉じた形から', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    fireEvent.click(screen.getByTestId('notice-more'));
    act(() => useStore.setState({ notice: `${LONG}。もう一度` }));
    expect(screen.getByTestId('notice').classList.contains('open')).toBe(false);
    expect(screen.getByTestId('notice-more').getAttribute('aria-expanded')).toBe('false');
  });

  it('閉じたあと同じ文がもう一度出ても閉じた形から（自動で消える）', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    fireEvent.click(screen.getByTestId('notice-more'));
    fireEvent.click(screen.getByLabelText('お知らせを閉じる'));
    act(() => useStore.setState({ notice: LONG }));
    expect(screen.getByTestId('notice').classList.contains('open')).toBe(false);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(useStore.getState().notice).toBeNull();
  });

  it('A を開く → B → A と変わっても A は閉じた形から', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    fireEvent.click(screen.getByTestId('notice-more'));
    act(() => useStore.setState({ notice: `${LONG}。別の文` }));
    act(() => useStore.setState({ notice: LONG }));
    expect(screen.getByTestId('notice').classList.contains('open')).toBe(false);
  });

  it('読み上げは本文だけ（ボタンはお知らせの読み上げの外）', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(LONG);
    expect(status.contains(screen.getByTestId('notice-more'))).toBe(false);
  });

  it('✕ で閉じる', () => {
    act(() => useStore.setState({ notice: LONG }));
    render(<Notice />);
    fireEvent.click(screen.getByLabelText('お知らせを閉じる'));
    expect(useStore.getState().notice).toBeNull();
  });
});
