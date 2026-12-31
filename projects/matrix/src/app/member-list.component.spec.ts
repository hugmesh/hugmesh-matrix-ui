import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { MemberListComponent } from './member-list.component';
import { MatrixService, RoomMember } from './matrix.service';
import { expectAccessibleName, expectDescribedByHelp } from './a11y-help.spec-util';
import { expectReadableOnDarkPanels } from './dark-panel-contrast.spec-util';
import { DiscordPeopleService, DiscordPerson, DiscordRoom, rowsOf } from './discord-people';
import { ExtrasService } from './extras/extras.service';
import { SessionService } from './session.service';

class MatrixServiceStub {
  joinedMembers = jasmine.createSpy('joinedMembers').and.resolveTo([
    { userId: '@admin:test', displayName: 'Admin', membership: 'join', powerLevel: 100, presence: 'online' },
    { userId: '@bob:test', membership: 'join', powerLevel: 0, presence: 'offline' },
  ] as RoomMember[]);
  whoami = jasmine.createSpy('whoami').and.resolveTo('@admin:test');
  invite = jasmine.createSpy('invite').and.resolveTo(undefined);
  kick = jasmine.createSpy('kick').and.resolveTo(undefined);
  mxcToHttp = jasmine.createSpy('mxcToHttp').and.returnValue('');
}

const person = (id: string, name: string, more: Partial<DiscordPerson> = {}): DiscordPerson =>
  ({ id, name, username: name.toLowerCase() + '_1', mxid: null, in_room: false, joined_at: null, roles: [], ...more });
const NIN = person('8', 'Nin', { mxid: '@discord_8:test', in_room: true, status: 'dnd', devices: ['mobile', 'web'],
  activity: { kind: 'playing', text: 'Chess' }, roles: [{ name: 'Artist', color: '#ff0000' }], joined_at: '2026-01-02T00:00:00+00:00' });
const QUIET = person('9', 'Quiet', { status: 'offline', devices: [] });
const ROOM: DiscordRoom = { channel: 'art', server: 'S', presence: true, more_people: false, people: [NIN, QUIET] };

describe('MemberListComponent', () => {
  afterEach(() => TestBed.inject(SessionService).clear());
  let fixture: ComponentFixture<MemberListComponent>;
  let component: MemberListComponent;
  let matrix: MatrixServiceStub;
  let room: jasmine.Spy;
  const at = (id: string): HTMLElement => fixture.nativeElement.querySelector(`[data-testid="${id}"]`);
  const open = (key: string): void => { at('member-open-' + key).click(); fixture.detectChanges(); };

  beforeEach(async () => {
    localStorage.removeItem('hug.matrix.extras.v1');
    localStorage.removeItem('hug.session');
    matrix = new MatrixServiceStub();
    room = jasmine.createSpy('room').and.resolveTo(null);
    await TestBed.configureTestingModule({
      imports: [MemberListComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MatrixService, useValue: matrix },
        { provide: DiscordPeopleService, useValue: { room } },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ roomId: '!r:test' })) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MemberListComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('loads and power-sorts the members for the route\'s room', () => {
    expect(matrix.joinedMembers).toHaveBeenCalledWith('!r:test');
    expect(component.members().map((m) => m.userId)).toEqual(['@admin:test', '@bob:test']);
  });

  it('names a member with no display name by LOCALPART, never the full mxid, in the row and the kick label', () => {
    const row: HTMLElement = fixture.nativeElement.querySelector('[data-testid="member-@bob:test"]');
    const name = row.querySelector('.name') as HTMLElement;
    expect(name.textContent?.trim()).toBe('bob');
    expect(name.getAttribute('title')).toBe('@bob:test');
    open('@bob:test');
    expect(row.querySelector('[data-testid="btn-kick-@bob:test"]')?.getAttribute('aria-label')).toBe('Kick bob');
    expect(component.label({ userId: '@admin:test', displayName: 'Admin', membership: 'join', powerLevel: 100 })).toBe('Admin');
  });

  it('renders the member list as a labelled region', () => {
    const section = fixture.nativeElement.querySelector('[data-testid="member-list"]');
    expect(section.getAttribute('aria-label')).toBeTruthy();
  });

  it('exposes each presence dot as an image with a textual label', () => {
    const dot = fixture.nativeElement.querySelector('[data-testid="member-presence-@admin:test"]');
    expect(dot.getAttribute('role')).toBe('img');
    expect(dot.getAttribute('aria-label')).toContain('online');
  });

  it('labels the kick button with the member it acts on', () => {
    open('@bob:test');
    expect(at('btn-kick-@bob:test').getAttribute('aria-label')).toBe('Kick bob');
    open('@admin:test');
    expect(at('btn-kick-@admin:test')).withContext('nobody kicks themselves').toBeNull();
  });

  // ───────── MULTIUSER-SITUATIONAL: a mod kicks a member named in non-ASCII ─────────
  describe('MULTIUSER-SITUATIONAL — screenReaderName on the kick aria-label', () => {
    it('announces the ASCII screenReaderName (not the raw UTF-8 display name) for the kick target', async () => {
      matrix.joinedMembers.and.resolveTo([
        { userId: '@admin:test', displayName: 'Admin', membership: 'join', powerLevel: 100 },
        { userId: '@yamada:test', displayName: '山田太郎', screenReaderName: 'Yamada Taro', membership: 'join', powerLevel: 0, presence: 'online' },
      ] as RoomMember[]);
      const f = TestBed.createComponent(MemberListComponent);
      f.detectChanges();
      await f.whenStable();
      f.detectChanges();

      f.nativeElement.querySelector('[data-testid="member-open-@yamada:test"]').click();
      f.detectChanges();
      const kick = f.nativeElement.querySelector('[data-testid="btn-kick-@yamada:test"]');
      // Announced name = ASCII screenReaderName …
      expect(kick.getAttribute('aria-label')).toBe('Kick Yamada Taro');
      // … while the VISIBLE name stays the raw UTF-8 display name.
      const name = f.nativeElement.querySelector('[data-testid="member-@yamada:test"] .name');
      expect(name.textContent.trim()).toBe('山田太郎');
    });

    it('falls back to the display name in the aria-label when no screenReaderName is set', () => {
      // The default ASCII member ("Admin") has no screenReaderName.
      expect(component.ariaName(component.members().find((m) => m.userId === '@admin:test')!)).toBe('Admin');
    });
  });

  it('associates the invite input with a label', () => {
    const input = fixture.nativeElement.querySelector('[data-testid="input-invite-user"]');
    const label = fixture.nativeElement.querySelector('label[for="member-invite"]');
    expect(input.id).toBe('member-invite');
    expect(label).toBeTruthy();
  });

  it('maps power levels to human labels', () => {
    expect(component.powerLabel(100)).toBe('Admin');
    expect(component.powerLabel(50)).toBe('Moderator');
    expect(component.powerLabel(0)).toBe('Default');
  });

  it('invites a trimmed user id then reloads', async () => {
    component.inviteUser = '  @carol:test  ';
    await component.doInvite();
    expect(matrix.invite).toHaveBeenCalledWith('!r:test', '@carol:test');
    expect(component.inviteUser).toBe('');
  });

  // ───────── ANNOUNCED-FAILURE HONESTY: invite/kick rejections never no-op ─────────
  describe('announced membership-verb failures', () => {
    it('a REJECTED invite (403) is announced and keeps the typed target for retry', async () => {
      matrix.invite.and.rejectWith(new Error('invite failed: 403'));
      component.inviteUser = '@carol:test';
      await component.doInvite();
      fixture.detectChanges();
      expect(component.inviteUser).toBe('@carol:test'); // NOT cleared on failure
      const status = fixture.nativeElement.querySelector('[data-testid="member-list-status"]');
      expect(status).toBeTruthy();
      expect(status.getAttribute('role')).toBe('status');
      expect(status.textContent).toContain('Invite failed');
      expect(status.textContent).toContain('403');
    });

    it('a REJECTED kick (insufficient power level, 403) is announced — never a silent refresh', async () => {
      matrix.kick.and.rejectWith(new Error('kick failed: 403'));
      const target = component.members().find((m) => m.userId === '@admin:test')!;
      await component.doKick(target);
      fixture.detectChanges();
      const status = fixture.nativeElement.querySelector('[data-testid="member-list-status"]');
      expect(status).toBeTruthy();
      expect(status.textContent).toContain('Kick failed');
      expect(status.textContent).toContain('403');
      // The target row is still rendered — the kick did NOT apply.
      expect(fixture.nativeElement.querySelector('[data-testid="member-@admin:test"]')).toBeTruthy();
    });

    it('a server-ACCEPTED invite announces success and clears the input', async () => {
      component.inviteUser = '@carol:test';
      await component.doInvite();
      fixture.detectChanges();
      expect(component.inviteUser).toBe('');
      const status = fixture.nativeElement.querySelector('[data-testid="member-list-status"]');
      expect(status.textContent).toContain('Invited @carol:test');
    });
  });

  // ───────── HELP TEXT ─────────
  describe('help text wiring', () => {
    it('wires the invite input + button to present help', () => {
      const el = fixture.nativeElement as HTMLElement;
      expect(expectDescribedByHelp(el, '[data-testid="input-invite-user"]')).toContain('Matrix id');
      expectDescribedByHelp(el, '[data-testid="btn-invite"]');
    });

    it('describes the (destructive) kick action via help wired to every kick button', () => {
      open('@bob:test');
      const help = expectDescribedByHelp(fixture.nativeElement, '[data-testid="btn-kick-@bob:test"]');
      expect(help.toLowerCase()).toContain('removes them from this room');
      // and the kick button keeps a per-target accessible name
      expect(expectAccessibleName(fixture.nativeElement, '[data-testid="btn-kick-@bob:test"]'))
        .toContain('Kick');
    });
  });

  // ───────── GUI-19: the desktop members pane and a small phone ─────────
  // The pane is clamp(280px, 24vw, 420px).
  for (const width of [420, 280]) {
    it(`fits a ${width}px members pane with no sideways overflow`, () => {
      const el = fixture.nativeElement as HTMLElement;
      component.discord.set(ROOM);
      open('@bob:test');
      (at('member-invite-open').parentElement as HTMLDetailsElement).open = true;
      (at('member-safety-@bob:test').parentElement as HTMLDetailsElement).open = true;
      TestBed.inject(SessionService).set({ id: 'x', label: 'x', provider: 'google', roles: ['mod'], registrationComplete: true });
      component.safetyOpen.set(true);
      fixture.detectChanges();
      const pane = document.createElement('div');
      pane.style.cssText = `width:${width}px;overflow:auto`;
      el.parentElement!.insertBefore(pane, el);
      pane.appendChild(el);
      try {
        expect(el.querySelectorAll('.member').length).withContext('members rendered').toBeGreaterThan(0);
        expect(pane.scrollWidth - pane.clientWidth).withContext('no horizontal overflow in the pane').toBeLessThanOrEqual(0);
        const right = pane.getBoundingClientRect().right;
        for (const sel of ['[data-testid="input-invite-user"]', '.kick']) {
          const target = el.querySelector(sel);
          expect(target).withContext(`${sel} rendered`).toBeTruthy();
          expect(target!.getBoundingClientRect().right).withContext(`${sel} stays inside the pane`).toBeLessThanOrEqual(right + 0.5);
        }
      } finally {
        pane.replaceWith(el);
      }
    });
  }

  // ───────── GUI-19: secondary text on the DARK panel ─────────
  it('the invite/kick status line reads at >= 4.5:1 on the dark panel (was #888, 3.75:1)', () => {
    component.status.set('Invited @bob:test');
    fixture.detectChanges();
    expectReadableOnDarkPanels(fixture.nativeElement, '.status');
  });

  describe('one line per person', () => {
    it('keeps the controls out of the line, so that a name has room, and opens one person at a time', () => {
      expect(fixture.nativeElement.querySelectorAll('.kick, hug-role-actions').length).toBe(0);
      const el = fixture.nativeElement as HTMLElement;
      el.style.cssText = 'display:block;width:280px';
      expect((at('member-open-@bob:test').querySelector('.who') as HTMLElement).clientWidth).toBeGreaterThan(180);
      open('@bob:test');
      expect(fixture.nativeElement.querySelector('hug-role-actions')).withContext('made only when asked for').toBeNull();
      component.safetyOpen.set(true);
      fixture.detectChanges();
      expect(at('member-card-@bob:test').querySelector('hug-role-actions')).toBeTruthy();
      open('@admin:test');
      expect(fixture.nativeElement.querySelector('hug-role-actions')).toBeNull();
      expect(at('member-card-@bob:test')).toBeNull();
      expect(at('member-open-@admin:test').getAttribute('aria-expanded')).toBe('true');
    });

    it('closes on Escape and gives the focus back to the line', () => {
      document.body.appendChild(fixture.nativeElement);
      open('@bob:test');
      at('btn-kick-@bob:test').focus();
      at('btn-kick-@bob:test').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(at('member-card-@bob:test')).toBeNull();
      expect(document.activeElement).toBe(at('member-open-@bob:test'));
    });

    it('offers Kick only to somebody who may', () => {
      component.me.set('@bob:test');
      fixture.detectChanges();
      open('@admin:test');
      expect(at('btn-kick-@admin:test')).toBeNull();
    });
  });

  describe('a room connected to Discord', () => {
    beforeEach(async () => {
      matrix.joinedMembers.and.resolveTo([
        { userId: '@admin:test', displayName: 'Admin', membership: 'join', powerLevel: 100 },
        { userId: '@discord_8:test', displayName: 'Nin (Discord)', membership: 'join', powerLevel: 0 },
      ] as RoomMember[]);
      room.and.resolveTo(ROOM);
      component.roomIdInput = '!art:test';
      component.ngOnChanges({ roomIdInput: {} as any });
      await fixture.whenStable();
      fixture.detectChanges();
    });

    it('lists who has not written yet, apart, and invites or adds nobody', () => {
      expect(room).toHaveBeenCalledWith('!art:test');
      expect(at('member-list-reading').textContent).toContain('Quiet');
      expect(at('member-list-reading').textContent).not.toContain('Nin');
      open('discord:9');
      expect(at('member-card-discord:9').querySelector('hug-role-actions, .kick')).toBeNull();
      expect(matrix.invite).not.toHaveBeenCalled();
    });

    it('tells status, device, activity and roles', () => {
      expect(at('member-presence-@discord_8:test').getAttribute('aria-label')).toBe('Presence: do not disturb');
      expect(at('member-@discord_8:test').textContent).toContain('on a phone and the web');
      open('@discord_8:test');
      const card = at('member-card-@discord_8:test').textContent!;
      for (const t of ['nin_1', 'Playing Chess', 'Artist', '2026']) expect(card).toContain(t);
      expect(at('member-list-discord').textContent).toContain('1 of 2 online there');
    });

    it('says nothing about status when the bot may not see it', () => {
      const { status, devices, activity, ...rest } = NIN;
      component.discord.set({ ...ROOM, presence: false, people: [rest as DiscordPerson] });
      fixture.detectChanges();
      expect(at('member-presence-@discord_8:test')).toBeNull();
      expect(at('member-list-discord').textContent).not.toContain('online');
    });

    it('follows the extras', () => {
      const extras = TestBed.inject(ExtrasService);
      void extras.set('deviceIcons', false);
      void extras.set('discordRoles', true);
      void extras.set('usernames', true);
      fixture.detectChanges();
      const line = at('member-open-@discord_8:test').textContent!;
      expect(line).not.toContain('phone');
      expect(line).toContain('Artist');
      expect(line).toContain('nin_1');
    });

    it('finds a person by any of their names', () => {
      component.query.set('quiet_1');
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('.member').length).toBe(1);
    });
  });

  it('shows somebody with both accounts once, on their mesh line', () => {
    const members = [{ userId: '@ninmesh:test', membership: 'join', powerLevel: 0 }, { userId: '@discord_8:test', membership: 'join', powerLevel: 0 }] as RoomMember[];
    const both = { ...NIN, account: { username: 'ninmesh', matrixLocalpart: 'ninmesh' } };
    const { here, reading } = rowsOf(members, { ...ROOM, people: [both] });
    expect(here.map((r) => r.key)).toEqual(['@ninmesh:test']);
    expect(here[0].discord?.id).toBe('8');
    expect(reading).toEqual([]);
    expect(rowsOf(members, { ...ROOM, people: [NIN] }).here.length).toBe(2);
  });
});
