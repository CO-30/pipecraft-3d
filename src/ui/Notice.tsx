import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';

/** 表示の大きさが測れないとき（印刷の準備・テストの環境など）は、これより長い文を「長い」とみなす */
const LONG_CHARS = 60;

export function isLongNotice(text: string): boolean {
  return text.length > LONG_CHARS;
}

/**
 * つなげない配管などの短いお知らせ。下の図面の操作を邪魔しない（タッチは通り抜ける）。
 * 長い文ほど長く表示（4秒〜10秒）。✕ で閉じられる。
 * 狭い画面では 2 行だけ見せて図面と手順ガイドを隠さない（「自動でつなぐ」の結果など）。
 * 2 行に収まらないときだけ「詳しく」で全文を開き、開いている間は自動で消さない（読み終わったら ✕ か「たたむ」）。
 * 全文はいつも文書の中にある（PC の広い画面は今までどおり全文）。読み上げは本文だけ（ボタンの切り替えで読み直さない）。
 */
export function Notice() {
  const notice = useStore((s) => s.notice);
  const [open, setOpen] = useState<{ text: string } | null>(null);
  const [cut, setCut] = useState<boolean | null>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  // 新しいお知らせが来たら閉じた形から（同じ文がもう一度出たときも）
  useEffect(() => { setOpen(null); }, [notice]);
  const isOpen = !!notice && open?.text === notice;
  // 2 行に切れているかを測る（画面の向き・幅が変わったら測り直す）
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || isOpen) return;
    const measure = () => setCut(el.clientHeight ? el.scrollHeight > el.clientHeight + 1 : null);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [notice, isOpen]);
  useEffect(() => {
    if (!notice || isOpen) return;
    const t = setTimeout(() => useStore.getState().clearNotice(), Math.min(10_000, Math.max(4000, notice.length * 90)));
    return () => clearTimeout(t);
  }, [notice, isOpen]);
  if (!notice) return null;
  const more = isOpen || (cut ?? isLongNotice(notice));
  return (
    <div className={`toast notice${more ? ' long' : ''}${isOpen ? ' open' : ''}`} data-testid="notice">
      <span className="notice-text" role="status" ref={textRef}>{notice}</span>
      {more && (
        <button
          className="notice-more" data-testid="notice-more" aria-expanded={isOpen}
          onClick={() => setOpen(isOpen ? null : { text: notice })}
        >{isOpen ? 'たたむ ▴' : '詳しく ▾'}</button>
      )}
      <button className="notice-x" aria-label="お知らせを閉じる" onClick={() => useStore.getState().clearNotice()}>✕</button>
    </div>
  );
}
