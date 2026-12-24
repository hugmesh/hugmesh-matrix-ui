/** The page that plays a video. YouTube's own no-cookie host; the only one this
 *  app's and the shell's Content-Security-Policy let into a frame. */
export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com']);

/** The id of the first YouTube video that `text` links to, or null. */
export function youtubeId(text: unknown): string | null {
  if (typeof text !== 'string') {
    return null;
  }
  for (const [link] of text.matchAll(/\b(?:https?:\/\/)?(?:[a-z-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^\s<>"')\],;]+/gi)) {
    let url: URL;
    try {
      url = new URL(/^https?:/i.test(link) ? link : `https://${link}`);
    } catch {
      continue;
    }
    const host = url.hostname.replace(/^www\./, '');
    const [first, second] = url.pathname.split('/').filter(Boolean);
    const id = host === 'youtu.be' ? first
      : !HOSTS.has(host) ? null
        : first === 'watch' ? url.searchParams.get('v')
          : ['shorts', 'live', 'embed'].includes(first) ? second : null;
    if (id && VIDEO_ID.test(id)) {
      return id;
    }
  }
  return null;
}

/** The player for one video, `seconds` into it. `id` comes from {@link youtubeId}.
 *  `page` is this page's origin: the player takes its orders from there. */
export function youtubeEmbedUrl(id: string, seconds: number, page: string): string {
  const start = Math.max(0, Math.floor(seconds));
  return `${YOUTUBE_EMBED_ORIGIN}/embed/${id}?autoplay=1&playsinline=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(page)}${start ? `&start=${start}` : ''}`;
}

/** A video's title and still, fetched by whoever adds it to a room. */
export async function youtubeDetails(id: string): Promise<{ title: string; still: Blob | null }> {
  const get = (url: string) =>
    fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then((r) => (r.ok ? r : null)).catch(() => null);
  const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
  const [about, still] = await Promise.all([
    get(`https://www.youtube.com/oembed?format=json&url=${watch}`),
    get(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`),
  ]);
  const title = (await about?.json().catch(() => null))?.title;
  return {
    title: typeof title === 'string' ? title : '',
    still: (await still?.blob().catch(() => null)) ?? null,
  };
}
