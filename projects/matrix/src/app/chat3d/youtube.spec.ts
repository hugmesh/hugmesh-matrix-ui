import { youtubeEmbedUrl, youtubeId } from './youtube';

describe('YouTube links', () => {
  const ID = 'aqz-KE-bpKQ';

  for (const link of [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?app=desktop&v=${ID}&t=42s`,
    `youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `look at this: https://www.youtube.com/shorts/${ID}, it is great`,
    `https://www.youtube.com/live/${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
  ]) {
    it(`finds the video in: ${link}`, () => expect(youtubeId(link)).toBe(ID));
  }

  for (const other of [
    'just words', '', null, 42,
    'https://www.youtube.com/@somebody',
    'https://www.youtube.com/watch?v=short',
    `https://youtube.com.example.org/watch?v=${ID}`,
    `https://notyoutube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?v=${ID}%22onload`,
  ]) {
    it(`finds none in: ${other}`, () => expect(youtubeId(other)).toBeNull());
  }

  it('plays from where the others are', () => {
    expect(youtubeEmbedUrl(ID, 61.7, 'https://a.test')).toBe(`https://www.youtube-nocookie.com/embed/${ID}`
      + '?autoplay=1&playsinline=1&rel=0&enablejsapi=1&origin=https%3A%2F%2Fa.test&start=61');
    expect(youtubeEmbedUrl(ID, -5, 'https://a.test')).not.toContain('start');
  });
});
