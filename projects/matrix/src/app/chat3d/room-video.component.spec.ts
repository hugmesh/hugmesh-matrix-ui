import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatrixService } from '../matrix.service';
import { Chat3dPlacement } from './chat3d-scene.service';
import { RoomVideoComponent } from './room-video.component';

const ID = 'aqz-KE-bpKQ';

describe('RoomVideoComponent (YouTube in the 3D room)', () => {
  let fixture: ComponentFixture<RoomVideoComponent>;
  let getEvent: jasmine.Spy;
  const video = (over: Partial<Chat3dPlacement> = {}): Chat3dPlacement =>
    ({ surfaceId: 'screen-1', eventId: '$v', kind: 'youtube', label: 'A film', ...over });
  const find = (id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    getEvent = jasmine.createSpy('getEvent').and.resolveTo({ body: `A film https://youtu.be/${ID}` });
    TestBed.configureTestingModule({
      imports: [RoomVideoComponent],
      providers: [{ provide: MatrixService, useValue: { getEvent } }],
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
    find('btn-video-restart-screen-1').click();
    await settle();
    expect(find('chat3d-video-player').src).not.toContain('start=');
    find('btn-video-close').click();
    await settle();
    expect(find('chat3d-video-player')).toBeNull();
  });

  it('a click on the screen in the room plays it, and taking it down stops it', async () => {
    fixture.componentRef.setInput('placed', [video()]);
    fixture.componentRef.setInput('activated', video());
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
});
