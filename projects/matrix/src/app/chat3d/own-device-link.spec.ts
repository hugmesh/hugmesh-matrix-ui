import { ANSWER_LOOKS, ANSWER_WAIT_MS, OwnDeviceLink, SILENCE_MS } from './own-device-link';

/** Two pages of one person, with real connections; only the homeserver is made up. */
describe('OwnDeviceLink (one person on a headset and a computer)', () => {
  let pages: { link: OwnDeviceLink; log: string[]; got: Record<string, unknown>[]; tracks: (MediaStreamTrack | null | undefined)[] }[];
  let deaf: boolean;

  function page(party: string, vr: boolean): (typeof pages)[number] {
    const it_ = { link: new OwnDeviceLink(), log: [] as string[], got: [] as Record<string, unknown>[], tracks: [] as (MediaStreamTrack | null | undefined)[] };
    it_.link.onHelper = async () => void it_.log.push('helper');
    it_.link.onActive = () => void it_.log.push('active');
    it_.link.onMessage = (m) => void it_.got.push(m);
    it_.link.onTracks = (t) => void (it_.tracks = [...t]);
    it_.link.begin({
      party, me: '@me:t', vr, ice: [],
      signal: async (type, content) => {
        const wire = JSON.parse(JSON.stringify({ ...content, party_id: party }));
        for (const other of deaf ? [] : pages) {
          if (other !== it_) {
            await other.link.handle(type, wire, Date.now());
          }
        }
      },
    });
    pages.push(it_);
    return it_;
  }

  async function until(what: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !what(); i++) {
      await new Promise((done) => setTimeout(done, 25));
    }
    expect(what()).withContext(String(what)).toBeTrue();
  }

  beforeEach(() => {
    pages = [];
    deaf = false;
  });
  afterEach(() => pages.forEach((p) => p.link.end()));

  it('the headset leads although the computer was first, and only after the computer let go', async () => {
    const computer = page('a', false);
    const headset = page('b', true);
    await headset.link.invite();
    await until(() => headset.log.includes('active') && computer.link.role() === 'helper');
    expect(headset.link.role()).toBe('main');
    expect(computer.log).toEqual(['helper']);
    computer.link.setState({ inVr: false, mic: true, camera: true });
    await until(() => headset.link.other()?.camera === true);
    computer.link.send({ t: 'camera', b64: 'AAAA' });
    await until(() => headset.got.length === 1);
    expect(headset.got[0]).toEqual({ t: 'camera', b64: 'AAAA' });
  });

  it('of two alike the one that was first leads', async () => {
    const first = page('z', false);
    const second = page('a', false);
    await second.link.invite();
    await until(() => second.link.role() === 'helper');
    expect(first.link.role()).toBe('main');
  });

  it('both looking at once find each other', async () => {
    const [a, b] = [page('a', false), page('b', true)];
    await Promise.all([a.link.invite(), b.link.invite()]);
    await until(() => a.link.role() === 'helper' && b.link.role() === 'main');
  });

  it('a microphone and a window lent later arrive without a new connection', async () => {
    const computer = page('a', false);
    const headset = page('b', true);
    await headset.link.invite();
    await until(() => computer.link.role() === 'helper');
    const mic = new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0];
    const picture = document.createElement('canvas').captureStream(5).getVideoTracks()[0];
    expect(headset.tracks[0]).toBeFalsy();
    computer.link.setTracks([mic, picture]);
    computer.link.setState({ inVr: false, mic: true, camera: false });
    await until(() => headset.tracks[0]?.kind === 'audio');
    expect(headset.tracks[1]?.kind).toBe('video');
  });

  it('when one leaves the other carries on alone at once', async () => {
    const computer = page('a', false);
    const headset = page('b', true);
    await headset.link.invite();
    await until(() => computer.link.role() === 'helper');
    headset.link.end();
    await until(() => computer.link.role() === 'alone');
    expect(computer.log.at(-1)).toBe('active');
    expect(computer.tracks.every((t) => !t)).toBeTrue();
  });

  it('a headset that falls silent is given up', async () => {
    const computer = page('a', false);
    const headset = page('b', true);
    await headset.link.invite();
    await until(() => computer.link.role() === 'helper');
    computer.link.now = () => Date.now() + SILENCE_MS + 1;
    computer.link.tick();
    expect(computer.link.role()).toBe('alone');
  });

  it('nobody there: it goes on alone after a moment', async () => {
    jasmine.clock().install();
    try {
      deaf = true;
      const only = page('a', false);
      await only.link.invite();
      jasmine.clock().tick(ANSWER_WAIT_MS + 1);
      expect(only.log).withContext('it has not looked yet').toEqual([]);
      for (let i = 0; i < ANSWER_LOOKS; i++) {
        only.link.looked();
      }
      jasmine.clock().tick(ANSWER_WAIT_MS + 1);
      expect(only.log).toEqual(['active']);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('an invitation from long ago is not answered', async () => {
    const only = page('a', false);
    await only.link.handle('m.call.invite', { call_id: 'c3d-own-1', party_id: 'b', offer: {}, lifetime: 60_000 }, Date.now() - 3_600_000);
    expect(only.link.role()).toBe('alone');
    expect(only.log).toEqual([]);
  });
});
