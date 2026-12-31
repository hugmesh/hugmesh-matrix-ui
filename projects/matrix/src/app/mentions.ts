import { RoomMember } from './matrix.service';
import { displayLabel, localpartOf } from './display-label';

/** Someone who can be named in a message. */
export interface Mention { userId: string; name: string }

const MAX_OPTIONS = 8;

/** What is being typed after an "@" that ends at the caret: where the "@" is and the text after it. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(?:^|[\s(])@([^@\n]{0,40})$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

/** The people whose name, or a word in it, starts with the query; the best matches first. */
export function mentionOptions(members: RoomMember[], query: string): Mention[] {
  const q = query.toLowerCase();
  if (/^\s/.test(q)) return [];
  const rank = (m: RoomMember): number => {
    const name = displayLabel(m.userId, m.displayName).toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s(._-]+/).some((w) => w.startsWith(q)) || name.includes(' ' + q)) return 1;
    return localpartOf(m.userId).toLowerCase().startsWith(q) ? 2 : -1;
  };
  return members.map((m) => ({ m: { userId: m.userId, name: displayLabel(m.userId, m.displayName) }, r: rank(m) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.m.name.localeCompare(b.m.name))
    .slice(0, MAX_OPTIONS).map((x) => x.m);
}

/** The ids of the picked people whose "@name" is still in the message: only they are told about it. */
export function mentionedIn(body: string, picked: Mention[]): string[] {
  let rest = body;
  const ids: string[] = [];
  for (const p of [...picked].sort((a, b) => b.name.length - a.name.length)) {
    const parts = rest.split('@' + p.name);
    if (parts.length === 1 || ids.includes(p.userId)) continue;
    ids.push(p.userId);
    // "@Ann" is not in "@Anna": what a longer name took is gone. Two people with one name each need their own "@name".
    rest = parts[0] + '\n' + parts.slice(1).join('@' + p.name);
  }
  return ids;
}
