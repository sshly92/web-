const progressKey = (id: string) => 'mockmate:practiced:' + id;

export function readProgress(questions: { id: string }[]) {
  try {
    return new Set(questions.map(q => q.id).filter(id => localStorage.getItem(progressKey(id)) === '1'));
  } catch {
    return new Set<string>();
  }
}

export function togglePracticed(progress: Set<string>, id: string) {
  const next = new Set(progress);
  if (next.has(id)) {
    localStorage.removeItem(progressKey(id));
    next.delete(id);
  } else {
    localStorage.setItem(progressKey(id), '1');
    next.add(id);
  }
  return next;
}
