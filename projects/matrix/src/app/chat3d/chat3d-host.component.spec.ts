import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { MatrixService, TimelineEvent } from '../matrix.service';
import {
  Chat3dHostComponent, MAX_PICTURE_BYTES, MAX_QUEUED_ENVELOPES, MAX_ROSTER_ENTRIES, bytesToBase64,
} from './chat3d-host.component';
import { CHAT3D_STATE_TYPE, LEGACY_CHAT3D_STATE_TYPES } from './chat3d-state.service';
import { CHAT3D_SCENE_TYPE } from './chat3d-scene.service';
import { CHAT3D_AVATAR_TYPE, Chat3dAvatarState } from './chat3d-avatar.service';
import { CHAT3D_STAGE_TYPE, LEGACY_CHAT3D_STAGE_TYPES } from './chat3d-stage.service';
import { GAMES_BASE_URL, HostEnvelope, MAX_MEDIA_BYTES, decodeAsGame } from './chat3d-bridge';
import { randomChar3dConfig } from './char3d-config';
import { MeshCallService } from './mesh-call.service';
import { FaceTrackService } from './face-track.service';
import { DeviceRole, OtherDevice, OwnDeviceLink } from './own-device-link';
import { CAMERA_BODY_FLOATS } from './camera-body';
import { BLENDSHAPE_COUNT, BLENDSHAPE_NAMES, JAW_OPEN_INDEX } from './av-channel';

const GAMES = 'http://games.test';

class MatrixStub {
  whoami = jasmine.createSpy('whoami').and.resolveTo('@alice:test');
  setStateEvent = jasmine.createSpy('setStateEvent').and.resolveTo('$evt:1');
  roomState = jasmine.createSpy('roomState').and.resolveTo([]);
  getEvent = jasmine.createSpy('getEvent').and.rejectWith(new Error('not stubbed'));
  fetchMediaBytes = jasmine.createSpy('fetchMediaBytes').and.resolveTo(null);
  // The media panel (rendered when toggled open) probes these fail-soft.
  messages = jasmine.createSpy('messages').and.resolveTo({ events: [], start: '', end: '' });
  getThreads = jasmine.createSpy('getThreads').and.resolveTo({ events: [], start: '', end: '' });
  getPinnedEvents = jasmine.createSpy('getPinnedEvents').and.resolveTo([]);
  getStateEvent = jasmine.createSpy('getStateEvent').and.resolveTo(null);
  fetchMediaObjectUrl = jasmine.createSpy('fetchMediaObjectUrl').and.resolveTo('');
}

/** The mesh surface the host drives — real signals, spied methods, assignable
 *  callbacks (the specs invoke them to emulate peer traffic). */
class MeshStub {
  active = signal(false);
  admitted = signal(true);
  turnAvailable = signal(true);
  meshWarning = signal(false);
  micLive = signal(false);
  micNote = signal('');
  staleInviteNote = signal('');
  peerStates = signal({});
  transport = signal<'p2p' | 'sfu'>('p2p');
  routeNote = signal('');
  callMemberNote = signal('');
  poseProvider: (() => unknown) | null = null;
  blendshapesProvider: (() => unknown) | null = null;
  bodyProvider: (() => { bytes: Uint8Array; ts: number } | null) | null = null;
  onPeerBody: ((userId: string, bytes: Uint8Array) => void) | null = null;
  onPeerPose: ((userId: string, pose: { x: number; z: number; yaw: number; seat: number }) => void) | null = null;
  onPeerOpenness: ((userId: string, openness: number) => void) | null = null;
  onPeerBlendshapes: ((userId: string, values: Uint8Array) => void) | null = null;
  onPeerSpeaking: ((userId: string, speaking: boolean) => void) | null = null;
  onPeerScreen: ((userId: string, surfaceId: string | null, stream: MediaStream | null) => void) | null = null;
  onOwnSignal: unknown = null;
  onMicChange: unknown = null;
  onSignalsRead: unknown = null;
  onSetUp: (() => void) | null = null;
  partyId = 'me';
  ice: RTCIceServer[] = [];
  join = jasmine.createSpy('join').and.callFake(async () => {
    this.active.set(true);
    this.onSetUp?.();
  });
  setRole = jasmine.createSpy('setRole').and.resolveTo(undefined);
  skipOwnHistory = jasmine.createSpy('skipOwnHistory').and.resolveTo(undefined);
  signalOwn = jasmine.createSpy('signalOwn').and.resolveTo('');
  ownMic = () => null;
  lendMic = jasmine.createSpy('lendMic');
  setShare = jasmine.createSpy('setShare');
  setMic = jasmine.createSpy('setMic').and.callFake(async (on: boolean) => this.micLive.set(on));
  leave = jasmine.createSpy('leave').and.resolveTo(undefined);
  setParticipants = jasmine.createSpy('setParticipants');
  setMaxParticipants = jasmine.createSpy('setMaxParticipants');
}

/** My other device, as this page sees it. */
class LinkStub {
  role = signal<DeviceRole>('alone');
  other = signal<OtherDevice | null>(null);
  onHelper: () => Promise<void> = async () => undefined;
  onActive: () => void = () => undefined;
  onMessage: (msg: Record<string, unknown>) => void = () => undefined;
  onTracks: (tracks: (MediaStreamTrack | null)[]) => void = () => undefined;
  sent: Record<string, unknown>[] = [];
  send = (msg: Record<string, unknown>) => void this.sent.push(msg);
  begin = jasmine.createSpy('begin');
  end = jasmine.createSpy('end');
  invite = jasmine.createSpy('invite').and.resolveTo(undefined);
  handle = jasmine.createSpy('handle');
  setTracks = jasmine.createSpy('setTracks');
  setState = jasmine.createSpy('setState');
  join(role: DeviceRole, other: Partial<OtherDevice> = {}): void {
    this.other.set({ vr: false, inVr: false, mic: false, camera: false, ...other });
    this.role.set(role);
  }
}

class FaceTrackStub {
  status = signal<'idle' | 'starting' | 'running' | 'unavailable'>('idle');
  delegate = signal<'GPU' | 'CPU' | null>(null);
  note = signal('');
  faceVisible = signal(false);
  blendshapes = signal<Float32Array | null>(null);
  quantized: { values: Uint8Array; ts: number } | null = null;
  latestQuantized = (): { values: Uint8Array; ts: number } | null => this.quantized;
  onBody: ((joints: Float32Array) => void) | null = null;
  start = jasmine.createSpy('start').and.callFake(async () => this.status.set('running'));
  stop = jasmine.createSpy('stop');
}

function stateEvent(type: string, content: unknown, sender = '@mod:test', stateKey = ''): TimelineEvent {
  return { type, content, sender, stateKey, eventId: `$${type}${stateKey}`, roomId: '!r:test', originServerTs: 0 } as unknown as TimelineEvent;
}

const enabledConfig = (over: Record<string, unknown> = {}) =>
  stateEvent(CHAT3D_STATE_TYPE, { enabled: true, style: 'noir', maxParticipants: 8, allowMedia: true, stageModOnly: false, ...over });

const powerLevels = () =>
  stateEvent('m.room.power_levels', { users: { '@mod:test': 50 }, users_default: 0, state_default: 50, events: { [CHAT3D_SCENE_TYPE]: 0 } });

const avatarEvent = (owner: string, name: string) =>
  stateEvent(CHAT3D_AVATAR_TYPE, { v: 1, mode: 'guest', config: randomChar3dConfig(name), sticker: null, name }, owner, owner);

const memberEvent = (member: string, membership = 'join') =>
  stateEvent('m.room.member', { membership }, member, member);

/**
 * A room-state array as `/rooms/{id}/state` really returns it: the caller's
 * events PLUS a JOINED `m.room.member` row for me and for every avatar owner
 * that has none yet. The roster is membership-bound (departed/banned members
 * are not participants), so a fixture without membership rows is not a room —
 * a test that wants a DEPARTED member simply passes that member's own row.
 */
function roomState(...events: TimelineEvent[]): TimelineEvent[] {
  const stated = new Set(events.filter((e) => e.type === 'm.room.member').map((e) => e.stateKey));
  const implied = ['@alice:test', ...events.filter((e) => e.type === CHAT3D_AVATAR_TYPE).map((e) => e.stateKey ?? '')]
    .filter((m) => m && !stated.has(m));
  return [...new Set(implied)].map((m) => memberEvent(m)).concat(events);
}

const sceneEvent = (placements: unknown[]) =>
  stateEvent(CHAT3D_SCENE_TYPE, { placements }, '@member:test');

const placementRow = (surfaceId: string, label: string, kind = 'image') => ({ surfaceId, eventId: '$media1', kind, label });

/** A stage grant as a moderator writes it (sender drives the receive-side PL guard). */
const stageGrant = (userId: string | null, sender = '@mod:test') =>
  stateEvent(CHAT3D_STAGE_TYPE, { v: 1, userId }, sender);

/** One `m.room.message` as `/messages` returns it (newest first, `dir: 'b'`). */
function message(sender: string, body: string, extra: Record<string, unknown> = {}): TimelineEvent {
  return {
    type: 'm.room.message', sender, body,
    content: { msgtype: 'm.text', body, ...extra },
    eventId: `$msg${sender}${body}`, roomId: '!r:test', originServerTs: 0,
  } as unknown as TimelineEvent;
}

const myAvatar = (): Chat3dAvatarState =>
  ({ mode: 'guest', config: randomChar3dConfig('me'), sticker: null, name: 'Guest me' });

describe('Chat3dHostComponent (iframe embed + §5 postMessage bridge, host side)', () => {
  let fixture: ComponentFixture<Chat3dHostComponent>;
  let component: Chat3dHostComponent;
  let matrix: MatrixStub;
  let mesh: MeshStub;
  let faceTrack: FaceTrackStub;
  let posted: HostEnvelope[];
  let link: LinkStub;

  /** The embedded frame's contentWindow (the only legitimate message source). */
  function frameWindow(): Window {
    return fixture.nativeElement.querySelector('iframe').contentWindow;
  }

  /** Deliver a synthetic game→host message through the component chokepoint. */
  function deliver(data: unknown, origin = GAMES, source: unknown = frameWindow()): void {
    component.handleMessage(new MessageEvent('message', { data, origin, source: source as Window }));
  }

  async function create(events: TimelineEvent[], inputs: Partial<{ micEnabled: boolean; cameraEnabled: boolean }> = {}): Promise<void> {
    matrix.roomState.and.resolveTo(roomState(...events));
    fixture = TestBed.createComponent(Chat3dHostComponent);
    component = fixture.componentInstance;
    component.roomId = '!r:test';
    component.avatar = myAvatar();
    if (inputs.micEnabled !== undefined) {
      fixture.componentRef.setInput('micEnabled', inputs.micEnabled);
    }
    if (inputs.cameraEnabled !== undefined) {
      fixture.componentRef.setInput('cameraEnabled', inputs.cameraEnabled);
    }
    posted = [];
    spyOn(component, 'postToGame').and.callFake((env: HostEnvelope) => posted.push(env));
    fixture.detectChanges();
    // ngOnInit's chain is MANY promise hops deep (whoami → publishMyAvatar →
    // setStateEvent → initial pollOnce → roomState → getAvatarStates →
    // getModeratedSceneState). Each whenStable() round only re-queues the
    // test's continuation behind the chain's NEXT hop (room-settings mesh
    // precedent: "one whenStable() flakes, two is stable" for a 3-hop chain),
    // so settle with hop-count-plus-slack rounds — otherwise assertions race
    // the tail hops (queue still empty at deliver(ready), placements not yet
    // tracked, the avatar-publish rejection not yet noted).
    for (let i = 0; i < 10; i++) {
      await fixture.whenStable();
    }
    fixture.detectChanges();
  }

  beforeEach(() => {
    matrix = new MatrixStub();
    mesh = new MeshStub();
    faceTrack = new FaceTrackStub();
    link = new LinkStub();
    TestBed.configureTestingModule({
      imports: [Chat3dHostComponent],
      providers: [
        provideRouter([]),
        { provide: MatrixService, useValue: matrix },
        { provide: GAMES_BASE_URL, useValue: GAMES },
        { provide: MeshCallService, useValue: mesh },
        { provide: FaceTrackService, useValue: faceTrack },
        { provide: OwnDeviceLink, useValue: link },
      ],
    });
  });

  afterEach(() => fixture?.destroy());

  /** The first thing put on a surface, once its picture is ready. */
  async function placed(surface?: string): Promise<unknown[]> {
    const find = () => posted.filter((e) => e['t'] === 'placeMedia').map((e) => decodeAsGame(e)!)
      .find((a) => surface ? a[0] === surface : a[0] !== 'chat');
    for (let i = 0; i < 100 && !find(); i++) {
      await new Promise((done) => setTimeout(done, 20));
    }
    return find()!;
  }

  it('CHAT MONITOR: the last messages go to the wall as a picture, again only when they change', async () => {
    const one = message('@bob:test', 'hello');
    matrix.messages.and.resolveTo({ start: '', end: '', events: [one] });
    await create([enabledConfig(), powerLevels()]);
    deliver({ v: 1, t: 'ready' });
    const wall = await placed('chat');
    expect(atob(wall[2] as string).slice(1, 4)).toBe('PNG');
    const sent = () => posted.filter((e) => e['t'] === 'placeMedia').length;
    expect(sent()).toBe(1);
    await component.pollOnce();
    await new Promise((done) => setTimeout(done, 100));
    expect(sent()).toBe(1);
    matrix.messages.and.resolveTo({ start: '', end: '', events: [message('@bob:test', 'again'), one] });
    await component.pollOnce();
    for (let i = 0; i < 100 && sent() < 2; i++) {
      await new Promise((done) => setTimeout(done, 20));
    }
    expect(sent()).toBe(2);
    expect(wall[2]).not.toBe(decodeAsGame(posted.filter((e) => e['t'] === 'placeMedia')[1])![2]);
  });

  it('YOUTUBE: the screen shows the still that came with the message', async () => {
    matrix.getEvent.and.resolveTo({
      eventId: '$media1', content: { body: 'x', 'net.hugmesh.video_still': 'mxc://t/still' },
    } as unknown as TimelineEvent);
    matrix.fetchMediaBytes.and.resolveTo(new Uint8Array([5]).buffer);
    await create([enabledConfig(), powerLevels(), sceneEvent([placementRow('screen-1', 'film', 'youtube')])]);
    deliver({ v: 1, t: 'ready' });
    expect(atob((await placed())[2] as string).charCodeAt(0)).toBe(5);
    expect(matrix.fetchMediaBytes).toHaveBeenCalledWith('mxc://t/still', { maxBytes: MAX_PICTURE_BYTES });
    deliver({ v: 1, t: 'mediaActivate', surfaceId: 'screen-1' });
    expect(component.mediaPanelOpen()).toBeFalse();
    expect(component.activatedPlacement()?.kind).toBe('youtube');
  });

  const button = (id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement;
  const said = (t: string) => posted.filter((e) => e['t'] === t).map((e) => decodeAsGame(e)!);
  const pose = (seat = -1, x = 1) => deliver({ v: 1, t: 'localPose', x, z: 2, yaw: 0, seat });
  const FRAME = btoa('x'.repeat(89));

  it('SEAT: whoever sits can stand up from the bar', async () => {
    await create([enabledConfig()]);
    pose();
    fixture.detectChanges();
    expect(button('btn-chat3d-stand')).toBeNull();
    pose(3);
    fixture.detectChanges();
    button('btn-chat3d-stand').click();
    expect(said('stand')).toEqual([[]]);
  });

  it('BUTTONS: microphone and camera go on and off inside the room', async () => {
    await create([enabledConfig()]);
    button('btn-chat3d-mic').click();
    expect(mesh.setMic).toHaveBeenCalledWith(true);
    button('btn-chat3d-camera').click();
    expect(faceTrack.start).toHaveBeenCalled();
    fixture.detectChanges();
    expect(button('btn-chat3d-camera').textContent).toContain('off');
    button('btn-chat3d-camera').click();
    expect(faceTrack.stop).toHaveBeenCalled();
  });

  it('CAMERA: the joints it sees move my own character', async () => {
    await create([enabledConfig()], { cameraEnabled: true });
    deliver({ v: 1, t: 'ready' });
    faceTrack.onBody!(new Float32Array(CAMERA_BODY_FLOATS).fill(0.5));
    const [b64] = said('cameraBody')[0] as string[];
    expect(b64.length).toBe(540);
    expect(new Float32Array(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer)[100]).toBe(0.5);
  });

  describe('TWO DEVICES', () => {
    const face = () => btoa(String.fromCharCode(...new Uint8Array(BLENDSHAPE_COUNT).fill(200)));

    it('looks for my other device only when my character was here before me', async () => {
      await create([enabledConfig()]);
      await new Promise((done) => setTimeout(done, 20));
      expect(link.begin).toHaveBeenCalled();
      expect(link.invite).not.toHaveBeenCalled();
      fixture.destroy();
      await create([enabledConfig(), avatarEvent('@alice:test', 'me')]);
      await new Promise((done) => setTimeout(done, 20));
      expect(mesh.setRole).toHaveBeenCalledWith('hold');
      expect(link.invite).toHaveBeenCalled();
    });

    it('the headset gets the computer\'s camera, and passes on how everybody moves', async () => {
      await create([enabledConfig()]);
      deliver({ v: 1, t: 'ready' });
      link.join('main', { camera: true });
      deliver({ v: 1, t: 'vrState', active: true });
      link.onMessage({ t: 'camera', b64: 'AAAA' });
      expect(said('cameraBody')).toEqual([['AAAA']]);
      link.onMessage({ t: 'face', b64: face() });
      const sent = mesh.blendshapesProvider!() as { values: Uint8Array };
      expect(sent.values[JAW_OPEN_INDEX]).toBe(200);
      expect(sent.values[BLENDSHAPE_NAMES.indexOf('eyeBlinkLeft')]).withContext('the headset hides the eyes').toBe(0);
      deliver({ v: 1, t: 'localBody', b64: FRAME });
      mesh.onPeerPose!('@bob:test', { x: 1, z: 1, yaw: 0, seat: -1 });
      expect(link.sent).toContain({ t: 'game', call: 'body', args: ['@alice:test', FRAME] });
      expect(link.sent).toContain({ t: 'game', call: 'pose', args: ['@bob:test', 1, 1, 0, -1] });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[data-testid="chat3d-link-note"]').textContent).toContain('camera helps');
    });

    it('the computer lends its camera instead of moving me itself, and shows what the headset says', async () => {
      await create([enabledConfig()]);
      deliver({ v: 1, t: 'ready' });
      link.join('helper', { vr: true, inVr: true });
      faceTrack.onBody!(new Float32Array(CAMERA_BODY_FLOATS));
      expect(said('cameraBody')).toEqual([]);
      expect(link.sent.some((m) => m['t'] === 'camera')).toBeTrue();
      link.onMessage({ t: 'game', call: 'body', args: ['@alice:test', FRAME] });
      expect(said('body')).toEqual([['@alice:test', FRAME]]);
      const before = posted.length;
      link.onMessage({ t: 'game', call: 'placeMedia', args: ['screen-1', '{}', null] });
      expect(posted.length).withContext('only movements, nothing else').toBe(before);
    });

    it('whichever I walk on leads, and the other does not answer back', async () => {
      await create([enabledConfig()]);
      deliver({ v: 1, t: 'ready' });
      link.join('helper');
      pose(-1, 1);
      expect(link.sent.filter((m) => m['t'] === 'pose')).toEqual([{ t: 'pose', args: [1, 2, 0, -1] }]);
      link.onMessage({ t: 'game', call: 'pose', args: ['@alice:test', 4, 2, 0, -1] });
      pose(-1, 4);
      expect(link.sent.filter((m) => m['t'] === 'pose').length).toBe(1);
    });

    it('leaving on one device keeps my character while the other is still here', async () => {
      await create([enabledConfig()]);
      link.join('helper');
      matrix.setStateEvent.calls.reset();
      fixture.destroy();
      expect(mesh.leave).toHaveBeenCalledWith('replaced');
      expect(matrix.setStateEvent).not.toHaveBeenCalled();
    });
  });

  describe('A WINDOW ON THE TV', () => {
    const windowStream = () => document.createElement('canvas').captureStream(5);
    const moderator = (id: string) => stateEvent('m.room.power_levels', { users: { [id]: 50 }, users_default: 0, state_default: 50 });

    it('shows the window of a member who may place media, and of nobody else', async () => {
      await create([enabledConfig(), moderator('@bob:test'), avatarEvent('@bob:test', 'bob'), avatarEvent('@eve:test', 'eve')]);
      deliver({ v: 1, t: 'ready' });
      mesh.onPeerScreen!('@eve:test', 'screen-1', windowStream());
      expect(component.shared()).toBeNull();
      mesh.onPeerScreen!('@bob:test', 'screen-1', windowStream());
      expect(component.shared()?.label).toContain('bob');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(said('live')).toEqual([['screen-1']]);
      mesh.onPeerScreen!('@bob:test', null, null);
      expect(component.shared()).toBeNull();
    });

    it('mine goes to the others only when I may place media; to my own headset always', async () => {
      const stream = windowStream();
      spyOn(navigator.mediaDevices, 'getDisplayMedia').and.resolveTo(stream);
      await create([enabledConfig(), moderator('@bob:test')]);
      fixture.detectChanges();
      expect(button('btn-chat3d-share').disabled).toBeTrue();
      link.join('helper', { vr: true });
      fixture.detectChanges();
      expect(button('btn-chat3d-share').disabled).toBeFalse();
      await component.toggleShare();
      expect(mesh.setShare).toHaveBeenCalledWith(null);
      expect(mesh.setShare).not.toHaveBeenCalledWith(jasmine.objectContaining({ surfaceId: 'screen-1' }));
      expect(link.setTracks.calls.mostRecent().args[0][1]).toBe(stream.getVideoTracks()[0]);
      expect(link.sent).toContain({ t: 'window', on: true });
      component.stopShare();
      expect(stream.getVideoTracks()[0].readyState).toBe('ended');
    });
  });

  it('embeds the games wasm bundle in matrix mode with XR/mic/camera allow and NO sandbox', async () => {
    await create([enabledConfig()]);
    const iframe = fixture.nativeElement.querySelector('[data-testid="chat3d-frame"]');
    expect(iframe.getAttribute('src'))
      .toBe(`${GAMES}/_remotes/wasm-fragment/shadows-of-the-net/index.html?mode=matrix`
        + `&origin=${encodeURIComponent(window.location.origin)}`);
    expect(iframe.getAttribute('allow')).toBe('xr-spatial-tracking; microphone; camera; autoplay');
    // Godot needs full script execution — the isolation boundary is the
    // cross-origin iframe + origin-checked bridge, NOT a sandbox attribute.
    expect(iframe.hasAttribute('sandbox')).toBeFalse();
    expect(iframe.getAttribute('title')).toContain('Shadows of the Net');
  });

  it('the room fills its space instead of falling back to a 150px strip', async () => {
    await create([enabledConfig()]);
    const iframe = fixture.nativeElement.querySelector('[data-testid="chat3d-frame"]') as HTMLElement;
    expect(iframe.getBoundingClientRect().height).toBeGreaterThan(300);
  });

  it('REGRESSION: the frame URL carries ?origin= — the game shim has no other way '
     + 'to learn our origin (referrerpolicy=no-referrer kills its referrer fallback)', async () => {
    await create([enabledConfig()]);
    const iframe = fixture.nativeElement.querySelector('[data-testid="chat3d-frame"]');
    // no-referrer is deliberate (least leakage) — which is exactly why the
    // origin MUST travel in the query string instead.
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    const url = new URL(iframe.getAttribute('src'));
    expect(url.searchParams.get('mode')).toBe('matrix');
    expect(url.searchParams.get('origin')).toBe(window.location.origin);
    // A game shim that resolves no allowed origin disables postMessage in BOTH
    // directions, so an empty/absent origin param is a dead room.
    expect(url.searchParams.get('origin')).not.toBe('');
  });

  it('publishes MY avatar as room state (state_key = my mxid) on entry', async () => {
    await create([enabledConfig()]);
    expect(matrix.setStateEvent).toHaveBeenCalledWith(
      '!r:test', CHAT3D_AVATAR_TYPE,
      jasmine.objectContaining({ v: 1, mode: 'guest', name: 'Guest me' }),
      '@alice:test',
    );
    expect(component.avatarNote()).toBe('');
  });

  it('surfaces an honest note when the avatar publish is refused (silhouette warning)', async () => {
    matrix.setStateEvent.and.rejectWith(new Error('403'));
    await create([enabledConfig()]);
    fixture.detectChanges();
    expect(component.avatarNote().toLowerCase()).toContain('silhouette');
    expect(fixture.nativeElement.querySelector('[data-testid="chat3d-avatar-note"]')).toBeTruthy();
  });

  it('ORIGIN CHECK: drops a ready handshake from any non-games origin', async () => {
    await create([enabledConfig()]);
    deliver({ v: 1, t: 'ready' }, 'https://evil.test');
    expect(component.ready()).toBeFalse();
    deliver({ v: 1, t: 'ready' }, '');
    expect(component.ready()).toBeFalse();
  });

  it('SOURCE CHECK: drops a games-origin message that is not from OUR embedded frame', async () => {
    await create([enabledConfig()]);
    deliver({ v: 1, t: 'ready' }, GAMES, null);
    expect(component.ready()).toBeFalse();
    deliver({ v: 1, t: 'ready' }, GAMES, window); // some other window
    expect(component.ready()).toBeFalse();
  });

  it('drops malformed payloads even from the right origin+source', async () => {
    await create([enabledConfig()]);
    deliver({ t: 'ready' });               // no version
    deliver({ v: 1, t: 'selfDestruct' });  // unknown type
    deliver('ready');                      // not an object
    expect(component.ready()).toBeFalse();
    expect(posted.length).toBe(0);
  });

  it('READY HANDSHAKE: identifies the local player first, then flushes the queued world', async () => {
    await create([
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      sceneEvent([placementRow('table-1', 'sunset', 'file')]),
    ]);
    // The initial poll ran before ready — everything queued, nothing posted.
    expect(posted.length).toBe(0);

    deliver({ v: 1, t: 'ready' });

    expect(component.ready()).toBeTrue();
    expect(posted[0]).toEqual(jasmine.objectContaining({ t: 'setLocal', userId: '@alice:test' }));
    const types = posted.map((e) => e['t']);
    expect(types).toContain('roster');
    expect(types).toContain('avatar');
    expect(types).toContain('placeMedia');
    // Decoded through the GAME's own argument mapping, never our field names.
    const roster = decodeAsGame(posted.find((e) => e['t'] === 'roster')!)!;
    expect(JSON.parse(roster[0] as string)).toEqual([{ userId: '@bob:test', name: 'bob' }]);
    const avatar = posted.find((e) => e['t'] === 'avatar')!;
    const avatarArgs = decodeAsGame(avatar)!;
    expect(avatarArgs[0]).toBe('@bob:test');
    expect(JSON.parse(avatarArgs[1] as string)).toEqual(randomChar3dConfig('bob'));
    // NOTHING outside the §5 signature: an extra key is invisible to the game
    // (it decodes `args` or the signature-named fields and nothing else), so
    // shipping one only pretended billboard mode was represented.
    expect(Object.keys(avatar).sort()).toEqual(['args', 'configJson', 't', 'userId', 'v']);
    const place = decodeAsGame(posted.find((e) => e['t'] === 'placeMedia' && decodeAsGame(e)![0] !== 'chat')!)!;
    expect(place[0]).toBe('table-1');
    expect(JSON.parse(place[1] as string)).toEqual({ eventId: '$media1', kind: 'file', label: 'sunset' });
    expect(place[2]).toBeNull(); // file kind = label plaque, no texture
  });

  it('LEGACY read-fallback: a room enabled under EITHER pre-rebrand config name still boots its 3D view', async () => {
    // The 1Hz poll's enabled-gate scans the room state itself (it never goes
    // through Chat3dStateService), so the generation chain must hold HERE too
    // or every pre-rebrand room turns into a permanent "disabled" screen.
    for (const legacyType of LEGACY_CHAT3D_STATE_TYPES) {
      await create([
        { ...enabledConfig(), type: legacyType },
        powerLevels(), avatarEvent('@bob:test', 'bob'),
      ]);
      deliver({ v: 1, t: 'ready' });
      expect(component.config()?.enabled).withContext(legacyType).toBeTrue();
      expect(component.disabledNote()).withContext(legacyType).toBe('');
      expect(posted.map((e) => e['t'])).withContext(legacyType).toContain('roster');
      component.ngOnDestroy();
      posted.length = 0;
    }
  });

  it('NAMETAG: a member with no display name falls back to the LOCALPART, not the raw mxid', async () => {
    // The game builds its nametag from the mxid localpart and discards the
    // supplied `name`. Whichever side wins that disagreement, the tag has to
    // read the same — so the host's fallback is now the localpart the game
    // would derive, instead of the full mxid it used to send.
    const nameless = stateEvent(
      CHAT3D_AVATAR_TYPE,
      { v: 1, mode: 'guest', config: randomChar3dConfig('bob'), sticker: null, name: '' },
      '@bob:test', '@bob:test',
    );
    await create([enabledConfig(), powerLevels(), nameless]);
    deliver({ v: 1, t: 'ready' });
    const roster = decodeAsGame(posted.find((e) => e['t'] === 'roster')!)!;
    expect(JSON.parse(roster[0] as string)).toEqual([{ userId: '@bob:test', name: 'bob' }]);
  });

  it('BILLBOARD: a sticker member ships configJson null and NO out-of-signature fields', async () => {
    // The host used to hang mode/sticker/name off the avatar envelope as a
    // "billboard hint". The game cannot decode a field outside the signature,
    // and cannot fetch an mxc:// from the games origin even if it could — so
    // that was a pretence, not a feature. What it CAN do is keep its
    // deterministic stand-in rig for a member with no config, and take the
    // display name off the roster row (which carries it for everybody).
    const billboard = stateEvent(
      CHAT3D_AVATAR_TYPE,
      { v: 1, mode: 'billboard', config: null, sticker: 'mxc://t/sticker', name: 'Kusanagi' },
      '@bill:test', '@bill:test',
    );
    await create([enabledConfig(), powerLevels(), billboard]);
    deliver({ v: 1, t: 'ready' });

    const avatar = posted.filter((e) => e['t'] === 'avatar')
      .find((e) => decodeAsGame(e)![0] === '@bill:test')!;
    expect(avatar).toBeDefined();
    expect(decodeAsGame(avatar)).toEqual(['@bill:test', null]);
    expect(Object.keys(avatar).sort()).toEqual(['args', 'configJson', 't', 'userId', 'v']);
    expect(avatar['sticker']).toBeUndefined();
    expect(avatar['mode']).toBeUndefined();

    // …and the name still reaches the game, in the roster row that documents it
    // as the nametag source.
    const roster = decodeAsGame(posted.find((e) => e['t'] === 'roster')!)!;
    expect(JSON.parse(roster[0] as string)).toEqual([{ userId: '@bill:test', name: 'Kusanagi' }]);
  });

  it('STICKER PRODUCER: a flat member\'s picture reaches the game as bytes, after the roster', async () => {
    const billboard = (sticker: string) => stateEvent(CHAT3D_AVATAR_TYPE,
      { v: 1, mode: 'billboard', config: null, sticker, name: 'Kusanagi' }, '@bill:test', '@bill:test');
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    matrix.fetchMediaBytes.and.resolveTo(png);
    await create([enabledConfig(), powerLevels(), billboard('mxc://t/sticker')]);
    await component.pollOnce(); // the roster row is re-queued behind the picture when somebody joins
    deliver({ v: 1, t: 'ready' });

    const calls = posted.map((e) => e['t']);
    const sticker = posted.find((e) => e['t'] === 'sticker')!;
    expect(decodeAsGame(sticker)).toEqual(['@bill:test', bytesToBase64(png), 'image/png']);
    expect(calls.indexOf('roster')).toBeLessThan(calls.indexOf('sticker'));

    // Coming back as a 3D character takes the picture away again.
    matrix.roomState.and.resolveTo(roomState(enabledConfig(), powerLevels(), avatarEvent('@bill:test', 'bill')));
    await component.pollOnce();
    expect(decodeAsGame(posted.filter((e) => e['t'] === 'sticker').pop()!)).toEqual(['@bill:test', null, null]);
  });

  it('EXPRESSION PRODUCER: each participant\'s newest message drives their face', async () => {
    // The game received, dispatched and unit-tested `expression` while the host
    // had NO producer at all — every avatar wore `neutral` forever. The signal
    // is the 2D VN stage's: explicit `vn.expression` > sentiment > neutral.
    matrix.messages.and.resolveTo({
      start: '', end: '',
      events: [
        message('@bob:test', 'lol that is great'),                     // newest → happy
        message('@bob:test', 'I am so sorry'),                         // older, ignored
        message('@carol:test', 'whatever', { 'vn.expression': 'smug' }), // explicit wins
        message('@nobody:test', 'wow!!'),                              // not a participant
      ],
    });
    await create([
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'), avatarEvent('@carol:test', 'carol'),
    ]);
    deliver({ v: 1, t: 'ready' });

    const expressions = posted.filter((e) => e['t'] === 'expression').map((e) => decodeAsGame(e)!);
    expect(expressions).toContain(['@bob:test', 'happy']);
    expect(expressions).toContain(['@carol:test', 'smug']);
    // Neither a non-participant nor a silent member gets an envelope (a rig
    // already starts on `neutral`, and the game ensure()s a body for any id it
    // is handed — a stray message id would conjure a participant).
    expect(expressions.map((a) => a[0])).not.toContain('@nobody:test');
    expect(expressions.map((a) => a[0])).not.toContain('@alice:test');
  });

  it('EXPRESSION PRODUCER: only CHANGES are pushed, and a message removes the last one', async () => {
    matrix.messages.and.resolveTo({ start: '', end: '', events: [message('@bob:test', 'haha yes')] });
    await create([enabledConfig(), powerLevels(), avatarEvent('@bob:test', 'bob')]);
    deliver({ v: 1, t: 'ready' });
    const afterReady = posted.length;

    await component.pollOnce();
    expect(posted.length).toBe(afterReady); // same newest message ⇒ nothing resent

    matrix.messages.and.resolveTo({ start: '', end: '', events: [message('@bob:test', 'ugh, wtf')] });
    await component.pollOnce();
    expect(decodeAsGame(posted[posted.length - 1])).toEqual(['@bob:test', 'angry']);
  });

  it('EXPRESSION PRODUCER: a denied /messages read never disturbs the room', async () => {
    matrix.messages.and.rejectWith(new Error('403'));
    await create([enabledConfig(), powerLevels(), avatarEvent('@bob:test', 'bob')]);
    deliver({ v: 1, t: 'ready' });
    expect(posted.filter((e) => e['t'] === 'expression').length).toBe(0);
    expect(posted.filter((e) => e['t'] === 'roster').length).toBe(1); // the rest still ran
  });

  it('STAGE PRODUCER, LEGACY LEG end-to-end: a pre-rebrand room (legacy config + legacy grant) resolves the holder into the UI signals', async () => {
    // Live-verification gap closure: a headless browser cannot observe the
    // in-canvas holder nametag, and the roster/sender gates give a suppressed
    // holder several benign explanations — so the FULL component-level signal
    // path (legacy-named events → stageHolder()/onStage(), the aria-pressed
    // and "X is on the stage" sources) is pinned here, where every gate can
    // be satisfied deliberately. Both legacy generations, entirely
    // legacy-named state: config AND grant AND nothing canonical present.
    for (let gen = 0; gen < LEGACY_CHAT3D_STAGE_TYPES.length; gen++) {
      posted.length = 0;
      await create([
        { ...enabledConfig(), type: LEGACY_CHAT3D_STATE_TYPES[gen] },
        powerLevels(),
        avatarEvent('@alice:test', 'alice'), // me — the grant holder, in-roster
        stateEvent(LEGACY_CHAT3D_STAGE_TYPES[gen], { v: 1, userId: '@alice:test' }, '@mod:test'),
      ]);
      deliver({ v: 1, t: 'ready' });
      expect(component.stageHolder()).withContext(LEGACY_CHAT3D_STAGE_TYPES[gen]).toBe('@alice:test');
      // I hold the grant ⇒ onStage() true — the button reads "Leave the
      // stage" with aria-pressed=true, headless or not.
      expect(component.onStage()).withContext(LEGACY_CHAT3D_STAGE_TYPES[gen]).toBeTrue();
      expect(posted.filter((e) => e['t'] === 'stage').map((e) => decodeAsGame(e)!))
        .withContext(LEGACY_CHAT3D_STAGE_TYPES[gen]).toEqual([['@alice:test', true]]);
    }
  });

  it('STAGE PRODUCER: a moderator grant lights the platform; a hand-over revokes first', async () => {
    // Same dead-channel story as `expression`: the game teleports a rig onto the
    // stage and lights the spotlight on this call, and refuses to invent a grant
    // of its own in matrix mode because "the host page owns stage grants".
    await create([
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'), avatarEvent('@carol:test', 'carol'),
      stageGrant('@bob:test'),
    ]);
    deliver({ v: 1, t: 'ready' });
    expect(posted.filter((e) => e['t'] === 'stage').map((e) => decodeAsGame(e)!))
      .toEqual([['@bob:test', true]]);
    expect(component.stageHolder()).toBe('@bob:test');

    // Hand it to carol: the game tracks ONE holder, so bob must be cleared first.
    matrix.roomState.and.resolveTo(roomState(
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'), avatarEvent('@carol:test', 'carol'),
      stageGrant('@carol:test'),
    ));
    const before = posted.length;
    await component.pollOnce();
    expect(posted.slice(before).filter((e) => e['t'] === 'stage').map((e) => decodeAsGame(e)!))
      .toEqual([['@bob:test', false], ['@carol:test', true]]);

    // Released: the platform empties, and an unchanged poll resends nothing.
    matrix.roomState.and.resolveTo(roomState(
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'), avatarEvent('@carol:test', 'carol'),
      stageGrant(null),
    ));
    await component.pollOnce();
    expect(decodeAsGame(posted[posted.length - 1])).toEqual(['@carol:test', false]);
    const settled = posted.length;
    await component.pollOnce();
    expect(posted.length).toBe(settled);
  });

  it('STAGE PRODUCER: below-PL and non-participant grants never reach the game', async () => {
    await create([
      enabledConfig({ stageModOnly: true }), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      stageGrant('@bob:test', '@bob:test'), // bob is not a moderator
    ]);
    deliver({ v: 1, t: 'ready' });
    expect(posted.filter((e) => e['t'] === 'stage').length).toBe(0);
    expect(component.stageHolder()).toBe('');

    // A moderator grant naming somebody who is NOT in the 3D roster is ignored
    // too — the game ensure()s a rig for any id it is handed.
    matrix.roomState.and.resolveTo(roomState(
      enabledConfig({ stageModOnly: true }), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      stageGrant('@ghost:test'),
    ));
    await component.pollOnce();
    expect(posted.filter((e) => e['t'] === 'stage').length).toBe(0);
  });

  it('STAGE CONTROL: greyed with a WHY below moderator PL, live for a moderator', async () => {
    await create([enabledConfig({ stageModOnly: true }), powerLevels(), avatarEvent('@bob:test', 'bob')]);
    fixture.detectChanges();
    const button = () => fixture.nativeElement.querySelector('[data-testid="btn-chat3d-stage"]');
    expect(component.mayDriveStage()).toBeFalse();          // alice is not a moderator
    expect(button().disabled).toBeTrue();
    expect(fixture.nativeElement.querySelector('[data-testid="c3d-stage-help"]').textContent)
      .toContain('moderator-only');

    // Promote alice and re-poll: the control comes alive and writes the grant.
    matrix.roomState.and.resolveTo(roomState(
      enabledConfig({ stageModOnly: true }),
      stateEvent('m.room.power_levels', { users: { '@alice:test': 50 }, users_default: 0, state_default: 50 }),
      avatarEvent('@bob:test', 'bob'),
    ));
    await component.pollOnce();
    fixture.detectChanges();
    expect(component.mayDriveStage()).toBeTrue();
    expect(button().disabled).toBeFalse();

    await component.toggleStage();
    expect(matrix.setStateEvent).toHaveBeenCalledWith(
      '!r:test', CHAT3D_STAGE_TYPE, { v: 1, userId: '@alice:test' }, '');
  });

  it('KILL SWITCH: a disabled room takes the spotlight down with the rest of the world', async () => {
    await create([
      enabledConfig(), powerLevels(), avatarEvent('@bob:test', 'bob'), stageGrant('@bob:test'),
    ]);
    deliver({ v: 1, t: 'ready' });
    matrix.roomState.and.resolveTo(roomState(enabledConfig({ enabled: false })));
    const before = posted.length;
    await component.pollOnce();
    expect(posted.slice(before).filter((e) => e['t'] === 'stage').map((e) => decodeAsGame(e)!))
      .toEqual([['@bob:test', false]]);
    expect(component.stageHolder()).toBe('');
  });

  it('DIFFS: an unchanged poll resends nothing; a removed placement sends clearMedia', async () => {
    await create([
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      sceneEvent([placementRow('table-1', 'sunset', 'file')]),
    ]);
    deliver({ v: 1, t: 'ready' });
    const afterReady = posted.length;

    await component.pollOnce();
    expect(posted.length).toBe(afterReady); // nothing changed ⇒ nothing sent

    matrix.roomState.and.resolveTo(roomState(
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      sceneEvent([]),
    ));
    await component.pollOnce();
    const clear = posted[posted.length - 1];
    expect(clear['t']).toBe('clearMedia');
    expect(decodeAsGame(clear)).toEqual(['table-1']);
  });

  it('shows the disabled note and pushes no WORLD when the room state stops parsing enabled', async () => {
    await create([enabledConfig({ enabled: false })]);
    deliver({ v: 1, t: 'ready' });
    await component.pollOnce();
    fixture.detectChanges();
    expect(component.disabledNote().toLowerCase()).toContain('disabled');
    expect(fixture.nativeElement.querySelector('[data-testid="chat3d-disabled-note"]')).toBeTruthy();
    // Nothing but the world-emptying calls — no roster/avatar/placeMedia.
    expect(posted.map((e) => e['t']).filter((t) => t !== 'setLocal' && t !== 'roster' && t !== 'clearMedia'))
      .toEqual([]);
  });

  it('REGRESSION: the moderator kill switch actually STOPS the live mic, camera and peer '
     + 'connections of everyone already inside — it is not just a notice', async () => {
    await create([
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      sceneEvent([placementRow('table-1', 'sunset', 'file')]),
    ], { micEnabled: true, cameraEnabled: true });
    deliver({ v: 1, t: 'ready' });
    expect(mesh.leave).not.toHaveBeenCalled();
    expect(faceTrack.stop).not.toHaveBeenCalled();
    const before = posted.length;

    // A moderator unticks "Enable the 3D room" mid-session.
    matrix.roomState.and.resolveTo(roomState(
      enabledConfig({ enabled: false }), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
      sceneEvent([placementRow('table-1', 'sunset', 'file')]),
    ));
    await component.pollOnce();
    fixture.detectChanges();

    // The mic capture, the camera tracker and every RTCPeerConnection are gone
    // (mesh.leave() sends the real m.call.hangup and clears the 1Hz/10Hz/15Hz
    // /30Hz timers) — previously they all stayed live for the tab's lifetime.
    expect(mesh.leave).toHaveBeenCalled();
    expect(faceTrack.stop).toHaveBeenCalled();
    // …and the note SAYS so rather than claiming only that nothing more loads.
    expect(component.disabledNote().toLowerCase()).toContain('microphone');
    // The world is blanked too: no ghost roster, no channel media left on the
    // surfaces of a room a moderator just switched off.
    const tail = posted.slice(before);
    expect(decodeAsGame(tail.find((e) => e['t'] === 'roster')!)![0]).toBe('[]');
    expect(decodeAsGame(tail.find((e) => e['t'] === 'clearMedia')!)).toEqual(['table-1']);

    // IDEMPOTENT: a room that stays disabled must not re-tear-down and re-push
    // an empty world on every 1Hz poll.
    const settled = posted.length;
    mesh.leave.calls.reset();
    await component.pollOnce();
    await component.pollOnce();
    expect(posted.length).toBe(settled);
    expect(mesh.leave).not.toHaveBeenCalled();
  });

  it('a re-ENABLED room brings the A/V legs back and re-pushes the whole world', async () => {
    await create([enabledConfig(), powerLevels(), avatarEvent('@bob:test', 'bob')], { cameraEnabled: true });
    deliver({ v: 1, t: 'ready' });
    matrix.roomState.and.resolveTo(roomState(enabledConfig({ enabled: false })));
    await component.pollOnce();
    mesh.join.calls.reset();
    faceTrack.start.calls.reset();

    matrix.roomState.and.resolveTo(roomState(enabledConfig(), powerLevels(), avatarEvent('@bob:test', 'bob')));
    const before = posted.length;
    await component.pollOnce();

    expect(component.disabledNote()).toBe('');
    expect(mesh.join).toHaveBeenCalled();
    expect(faceTrack.start).toHaveBeenCalled();
    // The diff baseline was dropped with the world, so bob is pushed again.
    const tail = posted.slice(before).map((e) => e['t']);
    expect(tail).toContain('roster');
    expect(tail).toContain('avatar');
  });

  it('vrState drives the VR badge; mediaActivate surfaces the placement label AND opens the media panel on it', async () => {
    await create([
      enabledConfig(), powerLevels(),
      sceneEvent([placementRow('screen-2', 'quarterly-report', 'file')]),
    ]);
    deliver({ v: 1, t: 'ready' });

    deliver({ v: 1, t: 'vrState', active: true });
    fixture.detectChanges();
    expect(component.vrActive()).toBeTrue();
    expect(fixture.nativeElement.querySelector('[data-testid="chat3d-vr-badge"]')).toBeTruthy();

    deliver({ v: 1, t: 'mediaActivate', surfaceId: 'screen-2' });
    fixture.detectChanges();
    expect(component.activatedLabel()).toBe('quarterly-report');
    expect(component.activatedPlacement()).toEqual(jasmine.objectContaining({ surfaceId: 'screen-2', eventId: '$media1' }));
    expect(component.mediaPanelOpen()).toBeTrue();
    expect(fixture.nativeElement.querySelector('[data-testid="chat3d-activated"]').textContent)
      .toContain('quarterly-report');
  });

  it('localPose is kept for the mesh broadcast (validated + clamped) and served by poseProvider', async () => {
    await create([enabledConfig()]);
    deliver({ v: 1, t: 'localPose', x: 1, z: 2, yaw: 0.25, seat: 4 });
    expect(component.lastLocalPose()).toEqual({ x: 1, z: 2, yaw: 0.25, seat: 4 });
    // The mesh's 10Hz pose tick reads exactly this via the provider the host wired.
    expect(mesh.poseProvider!()).toEqual({ x: 1, z: 2, yaw: 0.25, seat: 4 });
  });

  it('how I move in VR goes out to the others, and how they move comes in', async () => {
    await create([enabledConfig()]);
    expect(mesh.bodyProvider!()).toBeNull();
    const bytes = new Uint8Array(89).fill(65);
    const b64 = btoa(String.fromCharCode(...bytes));
    deliver({ v: 1, t: 'localBody', b64 });
    const first = mesh.bodyProvider!()!;
    expect(first.bytes).toEqual(bytes);
    deliver({ v: 1, t: 'localBody', b64 }); // holding still is a new frame too
    expect(mesh.bodyProvider!()!.ts).not.toBe(first.ts);
    deliver({ v: 1, t: 'ready' });
    mesh.onPeerBody!('@bob:test', bytes);
    expect(posted[posted.length - 1]).toEqual(jasmine.objectContaining({ t: 'body', args: ['@bob:test', b64] }));
  });

  it('Enter VR posts ONLY once the game is ready (a queued enterVR would lose its user gesture)', async () => {
    await create([enabledConfig()]);
    const btn = fixture.nativeElement.querySelector('[data-testid="btn-chat3d-enter-vr"]');
    expect(btn.disabled).toBeTrue();
    component.enterVr();
    expect(posted.some((e) => e['t'] === 'enterVR')).toBeFalse();

    deliver({ v: 1, t: 'ready' });
    fixture.detectChanges();
    expect(btn.disabled).toBeFalse();
    component.enterVr();
    expect(posted[posted.length - 1]).toEqual(jasmine.objectContaining({ t: 'enterVR' }));
  });

  // ───────────────────── Stage 2: A/V mesh wiring ─────────────────────

  it('JOINS the A/V mesh on entry (always — the data channel is the only pose transport) with the mic choice', async () => {
    await create([enabledConfig()], { micEnabled: true });
    expect(mesh.join).toHaveBeenCalledWith('!r:test', '@alice:test', { micEnabled: true });
    await create([enabledConfig()], { micEnabled: false });
    expect(mesh.join).toHaveBeenCalledWith('!r:test', '@alice:test', { micEnabled: false });
  });

  it('feeds the avatar-state roster and the room cap into the mesh each poll', async () => {
    await create([
      enabledConfig({ maxParticipants: 5 }), powerLevels(),
      avatarEvent('@bob:test', 'bob'), avatarEvent('@carol:test', 'carol'),
    ]);
    expect(mesh.setMaxParticipants).toHaveBeenCalledWith(5);
    expect(mesh.setParticipants).toHaveBeenCalledWith(['@bob:test', '@carol:test']);
  });

  it('REGRESSION: a member who LEFT or was BANNED is not a 3D participant — no ghost in the '
     + 'roster, no ghost in the mesh, no ghost holding an admission seat', async () => {
    await create([
      enabledConfig({ maxParticipants: 2 }), powerLevels(),
      memberEvent('@bob:test', 'leave'),
      memberEvent('@carol:test', 'ban'),
      avatarEvent('@bob:test', 'bob'),
      avatarEvent('@carol:test', 'carol'),
      avatarEvent('@dave:test', 'dave'),
    ]);
    deliver({ v: 1, t: 'ready' });

    // Nothing retracts a departed member's avatar for them and Matrix keeps the
    // state row, so without the membership bind @bob + @carol sort ahead of
    // @dave, fill both admission seats forever, and keep rendering in the scene.
    expect(mesh.setParticipants).toHaveBeenCalledWith(['@dave:test']);
    const roster = JSON.parse(decodeAsGame(posted.find((e) => e['t'] === 'roster')!)![0] as string);
    expect(roster).toEqual([{ userId: '@dave:test', name: 'dave' }]);
    expect(posted.filter((e) => e['t'] === 'avatar').map((e) => e['userId'])).toEqual(['@dave:test']);
  });

  it('REGRESSION: the roster push is CAPPED — a huge channel where everyone once entered '
     + 'cannot push hundreds of ≤8KB avatar envelopes into the iframe', async () => {
    const many = Array.from({ length: MAX_ROSTER_ENTRIES + 40 }, (_, i) =>
      avatarEvent(`@u${String(i).padStart(3, '0')}:test`, `u${i}`));
    await create([enabledConfig(), powerLevels(), ...many]);
    deliver({ v: 1, t: 'ready' });

    const roster = JSON.parse(decodeAsGame(posted.find((e) => e['t'] === 'roster')!)![0] as string);
    expect(roster.length).toBe(MAX_ROSTER_ENTRIES);
    expect(posted.filter((e) => e['t'] === 'avatar').length).toBe(MAX_ROSTER_ENTRIES);
    // Deterministic prefix of the sorted mxids, so every client picks the SAME
    // set — a per-client selection would desync who can see whom.
    expect(roster[0].userId).toBe('@u000:test');
    expect(roster[MAX_ROSTER_ENTRIES - 1].userId).toBe(`@u${String(MAX_ROSTER_ENTRIES - 1).padStart(3, '0')}:test`);
    expect((mesh.setParticipants.calls.mostRecent().args[0] as string[]).length).toBe(MAX_ROSTER_ENTRIES);
  });

  it('MY OWN row survives the roster cap even when my mxid sorts past it', async () => {
    // @alice sorts after every @u… mxid, so the plain prefix would drop me and
    // I would never see my own character in the room.
    const many = Array.from({ length: MAX_ROSTER_ENTRIES + 5 }, (_, i) =>
      avatarEvent(`@0u${String(i).padStart(3, '0')}:test`, `u${i}`));
    await create([enabledConfig(), powerLevels(), ...many, avatarEvent('@alice:test', 'me')]);
    deliver({ v: 1, t: 'ready' });

    const roster = JSON.parse(decodeAsGame(posted.find((e) => e['t'] === 'roster')!)![0] as string);
    expect(roster.map((r: { userId: string }) => r.userId)).toContain('@alice:test');
  });

  it('REGRESSION: leaving the view RETRACTS my avatar so I stop holding a 3D seat', async () => {
    await create([enabledConfig()]);
    matrix.setStateEvent.calls.reset();
    fixture.destroy();
    // Empty content = the retract; every receiver's strict parse drops it.
    expect(matrix.setStateEvent).toHaveBeenCalledWith('!r:test', CHAT3D_AVATAR_TYPE, {}, '@alice:test');
  });

  it('relays peer traffic INTO the game: pose, openness, blendshapes (base64), speaking', async () => {
    await create([enabledConfig()]);
    deliver({ v: 1, t: 'ready' });
    const before = posted.length;

    mesh.onPeerPose!('@bob:test', { x: 1, z: -2, yaw: 0.5, seat: 3 });
    mesh.onPeerOpenness!('@bob:test', 0.4);
    const vec = new Uint8Array(BLENDSHAPE_COUNT);
    vec[JAW_OPEN_INDEX] = 200;
    mesh.onPeerBlendshapes!('@bob:test', vec);
    mesh.onPeerSpeaking!('@bob:test', true);

    const tail = posted.slice(before);
    expect(tail.map((e) => e['t'])).toEqual(['pose', 'openness', 'blendshapes', 'speaking']);
    expect(decodeAsGame(tail[0])).toEqual(['@bob:test', 1, -2, 0.5, 3]);
    expect(decodeAsGame(tail[1])).toEqual(['@bob:test', 0.4]);
    const blend = decodeAsGame(tail[2])!;
    expect(blend[0]).toBe('@bob:test');
    expect(atob(String(blend[1])).charCodeAt(JAW_OPEN_INDEX)).toBe(200);
    expect(decodeAsGame(tail[3])).toEqual(['@bob:test', true]);
  });

  it('peer traffic arriving BEFORE the ready handshake queues instead of dropping', async () => {
    await create([enabledConfig()]);
    mesh.onPeerSpeaking!('@bob:test', true);
    expect(posted.length).toBe(0);
    deliver({ v: 1, t: 'ready' });
    const speaking = posted.filter((e) => e['t'] === 'speaking').map((e) => decodeAsGame(e)!);
    expect(speaking.some((a) => a[0] === '@bob:test' && a[1] === true)).toBeTrue();
  });

  it('REGRESSION: the pre-handshake queue COALESCES per (call, subject) instead of '
     + 'growing without bound while the game is silent', async () => {
    await create([enabledConfig()]);
    // The 10-30Hz motion ticks would otherwise pile up one envelope each for as
    // long as the handshake is missing — a whole-session leak on the failure path.
    for (let i = 0; i < 5_000; i++) {
      mesh.onPeerPose!('@bob:test', { x: i, z: 0, yaw: 0, seat: 1 });
      mesh.onPeerOpenness!('@bob:test', (i % 100) / 100);
    }
    expect(posted.length).toBe(0);

    deliver({ v: 1, t: 'ready' });
    const poses = posted.filter((e) => e['t'] === 'pose');
    const openness = posted.filter((e) => e['t'] === 'openness');
    expect(poses.length).toBe(1);
    expect(openness.length).toBe(1);
    // …and the value replayed is the NEWEST, not the oldest.
    expect(decodeAsGame(poses[0])![1]).toBe(4_999);
  });

  it('REGRESSION: the pre-handshake queue is HARD-CAPPED across distinct subjects — '
     + 'coalescing alone does not bound it', async () => {
    await create([enabledConfig()]);
    // Coalescing bounds the queue only per (call, subject). The subject space
    // is NOT fixed: peers enter and leave the 3D view for as long as the
    // handshake is missing, so `pose|@userN` keys accumulate one per mxid ever
    // seen — in a large channel that is the whole membership. The cap is the
    // only thing standing between a silent game and a session-long leak.
    const subjects = MAX_QUEUED_ENVELOPES * 3;
    for (let i = 0; i < subjects; i++) {
      mesh.onPeerPose!(`@peer${i}:test`, { x: i, z: 0, yaw: 0, seat: 1 });
    }
    expect(posted.length).toBe(0);

    deliver({ v: 1, t: 'ready' });
    // +1 = the setLocal the handshake sends before the flush.
    expect(posted.length).toBeLessThanOrEqual(MAX_QUEUED_ENVELOPES + 1);
    // The cap must really have BITTEN — otherwise this test would still pass
    // with the cap deleted (all 768 would simply be replayed).
    expect(posted.length).toBeLessThan(subjects);
    // Eviction is oldest-first, so the NEWEST subjects are the ones kept: the
    // queue must not degrade into "the first N mxids, forever".
    const kept = posted.filter((e) => e['t'] === 'pose').map((e) => decodeAsGame(e)![0]);
    expect(kept).toContain(`@peer${subjects - 1}:test`);
    expect(kept).not.toContain('@peer0:test');
  });

  it('REGRESSION: a game that never sends `ready` but DOES emit still unblocks the room '
     + '(the game re-announces only a bounded number of times)', async () => {
    await create([
      enabledConfig(), powerLevels(),
      avatarEvent('@bob:test', 'bob'),
    ]);
    expect(posted.length).toBe(0);
    expect(component.ready()).toBeFalse();

    // localPose is the ~10Hz callback the game emits for the whole session; it
    // can only exist once the in-frame shim installed and origin-matched.
    deliver({ v: 1, t: 'localPose', x: 1, z: 2, yaw: 0, seat: 0 });

    expect(component.ready()).toBeTrue();
    expect(posted[0]).toEqual(jasmine.objectContaining({ t: 'setLocal' }));
    expect(posted.map((e) => e['t'])).toContain('roster');
    expect(posted.map((e) => e['t'])).toContain('avatar');
  });

  it('starts the opt-in camera tracker ONLY when the join menu asked for it', async () => {
    await create([enabledConfig()], { cameraEnabled: false });
    expect(faceTrack.start).not.toHaveBeenCalled();
    await create([enabledConfig()], { cameraEnabled: true });
    expect(faceTrack.start).toHaveBeenCalled();
    // And the mesh's 15Hz broadcast reads the tracker through the provider.
    faceTrack.quantized = { values: new Uint8Array(BLENDSHAPE_COUNT), ts: 42 };
    expect(mesh.blendshapesProvider!()).toEqual({ values: new Uint8Array(BLENDSHAPE_COUNT), ts: 42 });
  });

  it('MY live face drives MY avatar in the game (desktop-first: local blendshapes envelope)', async () => {
    await create([enabledConfig()], { cameraEnabled: true });
    deliver({ v: 1, t: 'ready' });
    const before = posted.length;
    const raw = new Float32Array(BLENDSHAPE_COUNT);
    raw[JAW_OPEN_INDEX] = 1;
    faceTrack.quantized = { values: new Uint8Array(BLENDSHAPE_COUNT).fill(0), ts: 7 };
    faceTrack.quantized.values[JAW_OPEN_INDEX] = 255;
    faceTrack.blendshapes.set(raw);
    fixture.detectChanges(); // flush the effect
    const mine = posted.slice(before)
      .filter((e) => e['t'] === 'blendshapes')
      .map((e) => decodeAsGame(e)!)
      .find((a) => a[0] === '@alice:test')!;
    expect(mine).toBeDefined();
    expect(atob(String(mine[1])).charCodeAt(JAW_OPEN_INDEX)).toBe(255);
  });

  it('TEXTURE BYTES: an image placement posts real fetched bytes; video posts its poster thumbnail', async () => {
    matrix.getEvent.and.resolveTo({ eventId: '$media1', content: { url: 'mxc://t/pic' } } as TimelineEvent);
    matrix.fetchMediaBytes.and.resolveTo(new Uint8Array([9, 9, 9]).buffer);
    await create([
      enabledConfig(), powerLevels(),
      sceneEvent([placementRow('table-1', 'sunset', 'image')]),
    ]);
    deliver({ v: 1, t: 'ready' });
    const place = await placed();
    // BASE64, not an ArrayBuffer: the game JSON.stringify()s its inbound queue.
    expect(typeof place[2]).toBe('string');
    expect(place[2]).toBe(bytesToBase64(new Uint8Array([9, 9, 9]).buffer));
    expect(atob(place[2] as string).split('').map((c) => c.charCodeAt(0))).toEqual([9, 9, 9]);
    expect(matrix.fetchMediaBytes).toHaveBeenCalledWith('mxc://t/pic', { maxBytes: MAX_PICTURE_BYTES });

    // Video v1 = poster frame: the thumbnail endpoint, not the full file.
    matrix.roomState.and.resolveTo(roomState(
      enabledConfig(), powerLevels(),
      sceneEvent([placementRow('screen-1', 'clip', 'video')]),
    ));
    matrix.getEvent.and.resolveTo({ eventId: '$media1', content: { url: 'mxc://t/vid' } } as TimelineEvent);
    await component.pollOnce();
    expect(matrix.fetchMediaBytes).toHaveBeenCalledWith('mxc://t/vid', { thumbnail: true, w: 640, h: 360, method: 'scale' });
  });

  it('MEDIA CAP: an oversized texture is refused on the SEND side and says so in the log', async () => {
    // The game's own MAX_MEDIA_BYTES lives inside the ArrayBuffer→base64 helper,
    // which the base64-string transport that actually shipped never reaches —
    // so before this, NOTHING bounded the payload and each side's comments
    // assumed the other one did. Same number, both sides, enforced here too.
    const oversize = new Uint8Array(MAX_MEDIA_BYTES + 1);
    matrix.getEvent.and.resolveTo({ eventId: '$media1', content: { url: 'mxc://t/huge' } } as TimelineEvent);
    matrix.fetchMediaBytes.and.resolveTo(oversize.buffer);
    const warn = spyOn(console, 'warn');
    await create([
      enabledConfig(), powerLevels(),
      sceneEvent([placementRow('table-1', 'huge', 'image')]),
    ]);
    deliver({ v: 1, t: 'ready' });
    const place = await placed();
    expect(place[2]).toBeNull();                                   // plaque, not 5MB of base64
    expect(JSON.parse(place[1] as string)).toEqual(jasmine.objectContaining({ label: 'huge' }));
    expect(warn).toHaveBeenCalled();
    expect(warn.calls.mostRecent().args.join(' ')).toContain('table-1');
    expect(warn.calls.mostRecent().args.join(' ')).toContain(String(MAX_MEDIA_BYTES));
  });

  it('MEDIA CAP: a payload exactly AT the cap still goes through (off-by-one guard)', async () => {
    const atCap = new Uint8Array(MAX_MEDIA_BYTES);
    atCap[0] = 7;
    matrix.getEvent.and.resolveTo({ eventId: '$media1', content: { url: 'mxc://t/big' } } as TimelineEvent);
    matrix.fetchMediaBytes.and.resolveTo(atCap.buffer);
    await create([
      enabledConfig(), powerLevels(),
      sceneEvent([placementRow('table-1', 'big', 'image')]),
    ]);
    deliver({ v: 1, t: 'ready' });
    const place = await placed();
    expect(typeof place[2]).toBe('string');
    expect(atob(place[2] as string).charCodeAt(0)).toBe(7);
  });

  it('TEXTURE BYTES fail-soft: an unfetchable image degrades to a label plaque (bytes null)', async () => {
    matrix.getEvent.and.rejectWith(new Error('gone'));
    await create([
      enabledConfig(), powerLevels(),
      sceneEvent([placementRow('table-1', 'sunset', 'image')]),
    ]);
    deliver({ v: 1, t: 'ready' });
    const place = decodeAsGame(posted.find((e) => e['t'] === 'placeMedia' && decodeAsGame(e)![0] !== 'chat')!)!;
    expect(place[2]).toBeNull();
    expect(JSON.parse(place[1] as string)).toEqual(jasmine.objectContaining({ label: 'sunset' }));
  });

  it('HONEST A/V notes: dark TURN, refused mic, mesh strain and a full mesh each say WHY', async () => {
    await create([enabledConfig()], { micEnabled: true });
    fixture.detectChanges();
    expect(component.avNotes()).toEqual([]); // all capabilities live ⇒ silence

    mesh.turnAvailable.set(false);
    mesh.micNote.set('Microphone unavailable or refused — you are in the room listen-only.');
    mesh.meshWarning.set(true);
    mesh.admitted.set(false);
    mesh.staleInviteNote.set('A voice invitation was ignored because it was too old — check your device clock.');
    fixture.detectChanges();
    const notes = component.avNotes().join(' | ').toLowerCase();
    expect(notes).toContain('host/lan-only');
    expect(notes).toContain('listen-only');
    expect(notes).toContain('8 participants');
    expect(notes).toContain('full');
    // A dropped-as-stale invite is otherwise INVISIBLE: the member sits in a
    // silent room with no idea their clock (or a replaying peer) is the cause.
    expect(notes).toContain('too old');
    const rendered = fixture.nativeElement.querySelectorAll('[data-testid="chat3d-av-note"]');
    expect(rendered.length).toBe(5);
  });

  it('ABOVE THE CAP with no media server: the mesh\'s WHY note renders (MatrixRTC, #98)', async () => {
    await create([enabledConfig()]);
    expect(component.avNotes()).toEqual([]);
    mesh.routeNote.set('This room has 9 participants, more than the peer-to-peer voice cap of 8. The homeserver '
      + 'advertises no group-call media server (MatrixRTC focus), so voice and live motion stay peer-to-peer and '
      + 'only the first 8 participants get them.');
    fixture.detectChanges();
    const rendered = [...fixture.nativeElement.querySelectorAll('[data-testid="chat3d-av-note"]')]
      .map((el: Element) => el.textContent ?? '');
    expect(rendered.length).toBe(1);
    expect(rendered[0]).toContain('advertises no group-call media server');
  });

  it('ON THE SFU: the TURN/LAN-only note is suppressed (the media server owns ICE); route + membership notes show', async () => {
    await create([enabledConfig()]);
    mesh.turnAvailable.set(false);
    fixture.detectChanges();
    expect(component.avNotes().join(' ').toLowerCase()).toContain('host/lan-only'); // p2p: still honest
    mesh.transport.set('sfu');
    mesh.routeNote.set('This room has 9 participants, more than the peer-to-peer voice cap of 8, so voice and live '
      + 'motion now run through the group-call media server (MatrixRTC / LiveKit).');
    mesh.callMemberNote.set('This room does not let members announce a call (org.matrix.msc3401.call.member needs a '
      + 'lower power level), so other Matrix call apps will not list you in it.');
    fixture.detectChanges();
    const notes = component.avNotes().join(' | ').toLowerCase();
    expect(notes).not.toContain('host/lan-only');
    expect(notes).toContain('group-call media server');
    expect(notes).toContain('org.matrix.msc3401.call.member');
    expect(fixture.nativeElement.querySelectorAll('[data-testid="chat3d-av-note"]').length).toBe(2);
  });

  it('camera notes show for a camera turned on in the room too', async () => {
    await create([enabledConfig()], { cameraEnabled: false });
    expect(component.avNotes()).toEqual([]);
    faceTrack.note.set('Face tracking failed to load — your avatar\'s mouth follows your voice instead.');
    fixture.detectChanges();
    expect(component.avNotes().join(' ').toLowerCase()).toContain('face tracking failed');
  });

  it('tears the A/V stack down on destroy (mesh hangups + camera off)', async () => {
    await create([enabledConfig()], { cameraEnabled: true });
    fixture.destroy();
    expect(mesh.leave).toHaveBeenCalled();
    expect(faceTrack.stop).toHaveBeenCalled();
  });

  it('the media panel toggle renders the channel-media panel beside the frame', async () => {
    await create([enabledConfig()]);
    expect(fixture.nativeElement.querySelector('hug-chat3d-media-panel')).toBeNull();
    fixture.nativeElement.querySelector('[data-testid="btn-chat3d-media-panel"]').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('hug-chat3d-media-panel')).toBeTruthy();
  });
});
