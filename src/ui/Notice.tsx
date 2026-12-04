import { useEffect, useState } from 'react';
import { useStore } from '../state/store';

/** これより長い文は、スマホでは 2 行だけ見せて「詳しく」で開く */
const LONG_CHARS = 60;

export function isLongNotice(text: string): boolean {
  return text.length > LONG_CHARS;
}

/**
 * つなげない配管などの短いお知らせ。下の図面の操作を邪魔しない（タッチは通り抜ける）。
 * 長い文ほど長く表示（4秒〜10秒）。✕ で閉じられる。
 * 長い文（「自動でつなぐ」の結果など）は、狭い画面では 2 行だけ見せて図面と手順ガイドを隠さない。
 * 「詳しく」で全文を開き、開いている間は自動で消さない（読み終わったら ✕ か「たたむ」）。
 * 全文はいつも文書の中にある（読み上げ・検索で読める。PC の広い画面は今までどおり全文）。
 */
export function Notice() {
  const notice = useStore((s) => s.notice);
  const [open, setOpen] = useState<{ text: string } | null>(null);
  // 新しいお知らせが来たら閉じた形から
  const isOpen = !!notice && open?.text === notice;
  // 消えたら開いた印も忘れる（同じ文がもう一度出ても閉じた形から）
  useEffect(() => { if (!notice) setOpen(null); }, [notice]);
  useEffect(() => {
    if (!notice || isOpen) return;
    const t = setTimeout(() => useStore.getState().clearNotice(), Math.min(10_000, Math.max(4000, notice.length * 90)));
    return () => clearTimeout(t);
  }, [notice, isOpen]);
  if (!notice) return null;
  const long = isLongNotice(notice);
  return (
    <div className={`toast notice${long ? ' long' : ''}${isOpen ? ' open' : ''}`} role="status" data-testid="notice">
      <span className="notice-text">{notice}</span>
      {long && (
        <button
          className="notice-more" data-testid="notice-more" aria-expanded={isOpen}
          onClick={() => setOpen(isOpen ? null : { text: notice })}
        >{isOpen ? 'たたむ ▴' : '詳しく ▾'}</button>
      )}
      <button className="notice-x" aria-label="お知らせを閉じる" onClick={() => useStore.getState().clearNotice()}>✕</button>
    </div>
  );
}
