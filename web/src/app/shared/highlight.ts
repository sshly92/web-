export interface Segment {
  text: string;
  marked: boolean;
}

/** 把回答按"亮点"切成片段，用于荧光笔标记 */
export function markSegments(text: string, highlights: string[]): Segment[] {
  const needles = highlights.map((h) => h.replace(/…$/, '').trim()).filter((h) => h.length >= 4);
  const ranges: [number, number][] = [];
  for (const n of needles) {
    const at = text.indexOf(n);
    if (at >= 0) ranges.push([at, at + n.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const out: Segment[] = [];
  let pos = 0;
  for (const [start, end] of ranges) {
    if (start < pos) continue;
    if (start > pos) out.push({ text: text.slice(pos, start), marked: false });
    out.push({ text: text.slice(start, end), marked: true });
    pos = end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), marked: false });
  return out;
}
