import { ElementPlayer, LIVE_HEIGHT, LIVE_WIDTH, LivePainter, YoutubePlayer, overCorners } from './tv-player';
import { YOUTUBE_EMBED_ORIGIN } from './youtube';

describe('TV players', () => {
  it('lays a box exactly over the four corners of a screen seen from the side', () => {
    const corners = [0.2, 0.1, 0.7, 0.2, 0.7, 0.6, 0.2, 0.8];
    const box = document.createElement('div');
    box.style.cssText = `position:absolute;left:0;top:0;width:960px;height:540px;transform-origin:0 0;transform:${overCorners(corners, 960, 540, 1000, 500)}`;
    document.body.appendChild(box);
    const m = new DOMMatrix(getComputedStyle(box).transform);
    const at = (x: number, y: number) => {
      const p = m.transformPoint(new DOMPoint(x, y));
      return [p.x / p.w, p.y / p.w].map(Math.round);
    };
    expect([at(0, 0), at(960, 0), at(960, 540), at(0, 540)]).toEqual([[200, 50], [700, 100], [700, 300], [200, 400]]);
    box.remove();
    expect(overCorners([], 960, 540, 1000, 500)).toBeNull();
    expect(overCorners([0, 0, 0, 0, 0, 0, 0, 0], 960, 540, 1000, 500)).toBeNull();
  });

  describe('YouTube, by messages', () => {
    let sent: { event: string; func?: string; args?: unknown[] }[];
    let frame: Window;
    let player: YoutubePlayer;
    const hear = (data: unknown, origin = YOUTUBE_EMBED_ORIGIN, source: Window = frame) =>
      window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data), origin, source }));

    beforeEach(() => {
      sent = [];
      const el = document.body.appendChild(document.createElement('iframe'));
      frame = el.contentWindow!;
      spyOn(frame, 'postMessage').and.callFake(((data: string, to: string) => {
        expect(to).toBe(YOUTUBE_EMBED_ORIGIN);
        sent.push(JSON.parse(data));
      }) as never);
      player = new YoutubePlayer(() => frame);
    });
    afterEach(() => {
      player.close();
      document.querySelectorAll('iframe').forEach((f) => f.remove());
    });

    it('its buttons are orders to the player', () => {
      player.pause();
      player.seek(30);
      player.volume(0.5);
      expect(sent.map((m) => [m.func, ...m.args!])).toEqual([['pauseVideo'], ['seekTo', 30, true], ['setVolume', 50]]);
    });

    it('hears time, length and volume from the player, and from nobody else', () => {
      hear({ event: 'infoDelivery', info: { currentTime: 12, duration: 60, playerState: 1, volume: 40, muted: false } });
      expect(player.state()).toEqual({ playing: true, time: 12, duration: 60, volume: 0.4, muted: false });
      hear({ event: 'infoDelivery', info: { currentTime: 50 } }, 'https://evil.test');
      hear({ event: 'infoDelivery', info: { currentTime: 50 } }, YOUTUBE_EMBED_ORIGIN, window);
      expect(player.state().time).toBe(12);
      hear({ event: 'infoDelivery', info: { playerState: 2 } });
      expect(player.state().playing).toBeFalse();
    });

    it('says why a video does not play here', () => {
      hear({ event: 'onError', info: 150 });
      expect(player.problem()).toContain('only lets it play on YouTube');
    });
  });

  it('a film\'s pictures go to the room, whole and with bars where it is narrower', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 100;
    const c = canvas.getContext('2d')!;
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = canvas.captureStream(20);
    const paint = setInterval(() => { c.fillStyle = '#f00'; c.fillRect(0, 0, 100, 100); }, 20);
    const player = new ElementPlayer(video, true);
    player.play();
    const got = await new Promise<ImageBitmap>((done) => {
      const painter = new LivePainter(video, (b) => { painter.stop(); done(b); });
    });
    clearInterval(paint);
    expect([got.width, got.height]).toEqual([LIVE_WIDTH, LIVE_HEIGHT]);
    const look = document.createElement('canvas').getContext('2d')!;
    look.canvas.width = LIVE_WIDTH;
    look.canvas.height = LIVE_HEIGHT;
    look.drawImage(got, 0, 0);
    expect(look.getImageData(LIVE_WIDTH / 2, LIVE_HEIGHT / 2, 1, 1).data[0]).toBeGreaterThan(200);
    expect(look.getImageData(5, LIVE_HEIGHT / 2, 1, 1).data[0]).toBeLessThan(20);
    expect(player.state().playing).toBeTrue();
    player.close();
  });
});
