import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatrixService } from '../matrix.service';
import { Chat3dPlacement, Chat3dSceneService } from './chat3d-scene.service';
import { RoomVideoComponent } from './room-video.component';

const ID = 'aqz-KE-bpKQ';

describe('RoomVideoComponent (what plays on the screens)', () => {
  let fixture: ComponentFixture<RoomVideoComponent>;
  let getEvent: jasmine.Spy;
  let fetchMediaBytes: jasmine.Spy;
  let scene: { getSceneState: jasmine.Spy; setSceneState: jasmine.Spy };
  const video = (over: Partial<Chat3dPlacement> = {}): Chat3dPlacement =>
    ({ surfaceId: 'screen-1', eventId: '$v', kind: 'youtube', label: 'A film', ...over });
  const find = (id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    getEvent = jasmine.createSpy('getEvent').and.resolveTo({ body: `A film https://youtu.be/${ID}` });
    fetchMediaBytes = jasmine.createSpy('fetchMediaBytes').and.resolveTo(null);
    scene = {
      getSceneState: jasmine.createSpy('get').and.resolveTo({ placements: [video()] }),
      setSceneState: jasmine.createSpy('set').and.resolveTo(true),
    };
    TestBed.configureTestingModule({
      imports: [RoomVideoComponent],
      providers: [
        { provide: MatrixService, useValue: { getEvent, fetchMediaBytes } },
        { provide: Chat3dSceneService, useValue: scene },
      ],
    });
    fixture = TestBed.createComponent(RoomVideoComponent);
    fixture.componentRef.setInput('roomId', '!r:t');
  });

  async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((done) => setTimeout(done));
    }
    fixture.detectChanges();
  }

  it('shows nothing without a video, and asks YouTube for nothing before Watch', async () => {
    fixture.componentRef.setInput('placed', [video({ kind: 'image' })]);
    await settle();
    expect(find('chat3d-video')).toBeNull();
    fixture.componentRef.setInput('placed', [video()]);
    await settle();
    expect(find('btn-video-watch-screen-1')).toBeTruthy();
    expect(find('chat3d-video-player')).toBeNull();
  });

  it('Watch joins where the others are; From the start does not', async () => {
    fixture.componentRef.setInput('placed', [video({ startedAt: Date.now() - 90_000 })]);
    await settle();
    find('btn-video-watch-screen-1').click();
    await settle();
    expect(find('chat3d-video-player').src).toMatch(new RegExp(`^https://www\\.youtube-nocookie\\.com/embed/${ID}\\?.*&start=9[01]$`));
    find('btn-video-close').click();
    await settle();
    expect(find('chat3d-video-player')).toBeNull();
    find('btn-video-restart-screen-1').click();
    await settle();
    expect(find('chat3d-video-player').src).not.toContain('start=');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(find('chat3d-video-player')).withContext('Escape stops it too').toBeNull();
  });

  it('a click on the screen in the room plays it, and taking it down stops it', async () => {
    fixture.componentRef.setInput('placed', [video()]);
    await settle();
    fixture.componentInstance.activate(video());
    await settle();
    expect(find('chat3d-video-player')).toBeTruthy();
    fixture.componentRef.setInput('placed', []);
    await settle();
    expect(find('chat3d-video-player')).toBeNull();
  });

  it('says so when the message is gone', async () => {
    getEvent.and.resolveTo({ body: '', redacted: true });
    fixture.componentRef.setInput('placed', [video()]);
    await settle();
    find('btn-video-watch-screen-1').click();
    await settle();
    expect(find('chat3d-video-note').textContent).toContain('no longer');
  });

  it('lies over the screen in the room, or small in the corner while that is out of sight', async () => {
    const seen: unknown[] = [];
    fixture.componentInstance.watching.subscribe((w) => seen.push(w));
    fixture.nativeElement.querySelector('.over').style.cssText = 'position:absolute;width:800px;height:450px';
    fixture.componentRef.setInput('placed', [video()]);
    await settle();
    find('btn-video-watch-screen-1').click();
    await settle();
    expect(seen).toEqual([{ surfaceId: 'screen-1', closeUp: true }]);
    expect(find('chat3d-video-player').className).toContain('mini');
    fixture.componentRef.setInput('corners', [0.1, 0.1, 0.9, 0.1, 0.9, 0.9, 0.1, 0.9]);
    await settle();
    expect(find('chat3d-video-player').className).not.toContain('mini');
    const box = find('chat3d-video-player').getBoundingClientRect();
    const stage = fixture.nativeElement.querySelector('.over').getBoundingClientRect();
    expect(Math.round(box.left - stage.left)).toBe(80);
    expect(Math.round(box.width)).toBe(640);
    find('btn-video-look').click();
    expect(seen.at(-1)).toEqual({ surfaceId: 'screen-1', closeUp: false });
    find('btn-video-close').click();
    expect(seen.at(-1)).toEqual({ surfaceId: '', closeUp: false });
  });

  it('only who may place media can take it down for everyone', async () => {
    fixture.componentRef.setInput('placed', [video()]);
    await settle();
    expect(find('btn-video-takedown-screen-1')).toBeNull();
    fixture.componentRef.setInput('mayPlace', true);
    await settle();
    find('btn-video-takedown-screen-1').click();
    await settle();
    expect(scene.setSceneState).toHaveBeenCalledWith('!r:t', { placements: [] });
  });

  describe('a video of the chat', () => {
    const film = (startedAt: number) => video({ kind: 'video', startedAt });

    it('starts by itself on the screen in the room, for whoever is there', async () => {
      getEvent.and.resolveTo({ content: { url: 'mxc://t/film', info: { mimetype: 'text/html' } } });
      fetchMediaBytes.and.resolveTo(new Uint8Array(8).buffer);
      const live: unknown[] = [];
      fixture.componentInstance.live.subscribe((l) => live.push(l));
      fixture.componentRef.setInput('placed', [film(Date.now() - 1000)]);
      await settle();
      expect(live).toEqual([{ surfaceId: 'screen-1', on: true }]);
      expect(find('chat3d-film').src).toMatch(/^blob:/);
      expect((await (await fetch(find('chat3d-film').src)).blob()).type).toBe('video/mp4');
      find('btn-video-close').click();
      await settle();
      expect(live.at(-1)).toEqual({ surfaceId: 'screen-1', on: false });
      expect(find('chat3d-film')).withContext('and does not start again').toBeNull();
    });

    it('taken down while it loads, it does not start', async () => {
      getEvent.and.resolveTo({ content: { url: 'mxc://t/film' } });
      let loaded!: (b: ArrayBuffer) => void;
      fetchMediaBytes.and.returnValue(new Promise((done) => (loaded = done)));
      fixture.componentRef.setInput('placed', [film(Date.now())]);
      await settle();
      fixture.componentRef.setInput('placed', []);
      await settle();
      loaded(new Uint8Array(8).buffer);
      await settle();
      expect(find('chat3d-film')).toBeNull();
    });

    it('from days ago waits to be asked', async () => {
      fixture.componentRef.setInput('placed', [film(Date.now() - 3 * 86_400_000)]);
      await settle();
      expect(fetchMediaBytes).not.toHaveBeenCalled();
      expect(find('btn-video-watch-screen-1')).toBeTruthy();
    });

    it('in VR a click on its screen pauses it and lets it go on', async () => {
      getEvent.and.resolveTo({ content: { url: 'mxc://t/film' } });
      fetchMediaBytes.and.resolveTo(new Uint8Array(8).buffer);
      fixture.componentRef.setInput('vr', true);
      const p = film(Date.now());
      fixture.componentRef.setInput('placed', [p]);
      await settle();
      const toggle = spyOn(fixture.componentInstance, 'toggle');
      fixture.componentInstance.activate(p);
      expect(toggle).toHaveBeenCalled();
    });
  });
});
