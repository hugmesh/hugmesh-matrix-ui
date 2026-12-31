/** Query parts that only say who shared a link or which advert it came from. */
const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|twclid|ttclid|yclid|igshid?|mc_[ce]id|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|vero_id|oly_(anon|enc)_id)$/i;
/** Names too common to remove everywhere. */
const ON_SITE: readonly [RegExp, RegExp][] = [
  [/(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/i, /^(si|feature|pp)$/i],
  [/(^|\.)(twitter|x)\.com$/i, /^[st]$/i],
  [/(^|\.)amazon\.[a-z.]+$/i, /^(ref_?|pf_rd_[a-z]+|pd_rd_[a-z]+|psc|qid|sr|sprefix|crid|dib|dib_tag|tag)$/i],
];

/** The text with the tracking parts of its links taken out; everything else, letter for letter, stays. */
export function cleanLinks(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"]+/gi, (link) => {
    const [, base, query, hash] = /^([^?#]*)\?([^#]*)(#.*)?$/.exec(link) ?? [];
    if (query === undefined) return link;
    const host = /^https?:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(base)?.[1] ?? '';
    const site = ON_SITE.filter(([h]) => h.test(host)).map(([, names]) => names);
    const parts = query.split('&');
    const kept = parts.filter((p) => {
      const name = p.split('=')[0];
      return !TRACKING.test(name) && !site.some((s) => s.test(name));
    });
    return kept.length === parts.length ? link : base + (kept.length ? '?' + kept.join('&') : '') + (hash ?? '');
  });
}

/** The same file under a random name; its ending stays, so that it still opens. */
export function randomlyNamed(file: File): File {
  const ending = /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0] ?? '';
  const name = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
  return new File([file], name + ending.toLowerCase(), { type: file.type, lastModified: file.lastModified });
}

/** The angle of a person's colour: always the same for the same id. */
export function hueOf(userId: string): number {
  let h = 0;
  for (const c of userId) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return h % 360;
}
