import { MeshUserPickerComponent } from './mesh-user-picker.component';
import { Component, Input, OnChanges, OnDestroy, OnInit, SimpleChanges, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  MATRIX_ACCESS_DENIED_COPY, MATRIX_ROOM_JOINED_EVENT, MatrixForbiddenError, MatrixService, RoomMember,
} from './matrix.service';
import { RoleActionsComponent } from './role-actions.component';
import { accessibleName } from './accessible-name';
import { displayLabel } from './display-label';
import { mountRoute } from './mount-route';
import { LookRootDirective } from './look/look-root.directive';
import { SessionService } from './session.service';
import { DiscordPeopleService, DiscordPerson, DiscordRoom, Row, rowsOf } from './discord-people';
import { ExtrasService } from './extras/extras.service';

/** How often who is online on Discord is asked again while the list is on screen. */
const REFRESH_MS = 60_000;
const PRESENCE: Record<string, string> = { online: 'online', idle: 'away', unavailable: 'away', dnd: 'do not disturb', offline: 'offline' };
const DEVICE: Record<string, string> = { desktop: 'a computer', mobile: 'a phone', web: 'the web' };
const DOING: Record<string, string> = { playing: 'Playing ', listening: 'Listening to ', watching: 'Watching ', streaming: 'Streaming ', competing: 'Competing in ' };

/**
 * Who is in the room: one line per person, and everything that can be done or known about somebody in the part that
 * opens under their line, where it has the full width. In a room connected to a Discord channel it also shows who
 * reads along there without having written yet, and what Discord tells the bot about each person.
 */
@Component({
  selector: 'hug-member-list',
  // Look root: the member's general look (theme, light/dark, text size...) applies here.
  hostDirectives: [LookRootDirective],
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, RoleActionsComponent, MeshUserPickerComponent],
  templateUrl: './member-list.component.html',
  styleUrl: './member-list.component.scss',
})
export class MemberListComponent implements OnInit, OnDestroy, OnChanges {
  /** This remote's mount point — in-app links resolve against it
   *  (see mount-route.ts: absolute links bounce out of the remote). */
  readonly mount = mountRoute();
  private readonly matrix = inject(MatrixService);
  private readonly route = inject(ActivatedRoute);

  /** When EMBEDDED as a pane (rather than reached as its own route), the shell passes
   *  the room id directly. Mirrors room-view's roomIdInput so both panes are driven the
   *  same way; without it this component only works as a route, and a persistent
   *  members pane beside the timeline would be impossible. */
  @Input() roomIdInput: string | null = null;

  readonly roomId = signal<string | null>(null);
  readonly members = signal<RoomMember[]>([]);
  readonly me = signal<string | null>(null);
  /** ANNOUNCED invite/kick outcome (aria-live status region). A rejected verb —
   *  403 insufficient power level, invalid target, homeserver error — must
   *  surface here, never die as a silent no-op refresh. */
  readonly status = signal('');
  /** Whether the roster may be shown: `not-member` when the homeserver refused
   *  it (M_FORBIDDEN — the caller is not in the room), `denied` when the
   *  platform refused Matrix to the account (the role gate's empty 403). Both
   *  used to render as "Members (0)" beside a live invite box. */
  readonly access = signal<'ok' | 'not-member' | 'denied'>('ok');
  readonly accessDeniedCopy = MATRIX_ACCESS_DENIED_COPY;
  inviteUser = '';

  private readonly discordPeople = inject(DiscordPeopleService);
  readonly session = inject(SessionService);
  /** The moderation part asks the server for its queue, so it is made only when it is opened. */
  readonly safetyOpen = signal(false);
  readonly extras = inject(ExtrasService);
  readonly discord = signal<DiscordRoom | null>(null);
  readonly query = signal('');
  readonly opened = signal<string | null>(null);
  readonly rows = computed(() => rowsOf(this.members(), this.discord()));
  readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    const hit = (r: Row): boolean => !q || [this.nameOf(r), r.member?.userId, r.discord?.name, r.discord?.username, r.discord?.account?.username]
      .some((t) => t?.toLowerCase().includes(q));
    const { here, reading } = this.rows();
    return { here: here.filter(hit), reading: reading.filter(hit) };
  });
  /** Whether Kick is worth offering; the homeserver has the last word. */
  readonly mayKick = computed(() => this.session.isMod() || (this.members().find((m) => m.userId === this.me())?.powerLevel ?? 0) >= 50);
  readonly onlineText = computed(() => {
    const d = this.discord();
    if (!d?.presence || !this.extras.on('onlineCount')) return '';
    return `${d.people.filter((p) => p.status !== 'offline').length} of ${d.people.length} online there`;
  });
  private timer?: ReturnType<typeof setInterval>;

  private sub?: { unsubscribe(): void };

  ngOnInit(): void {
    void this.matrix.whoami().then((id) => this.me.set(id));
    void this.extras.load();
    this.timer = setInterval(() => {
      const rid = this.roomId();
      if (rid && this.discord() && !document.hidden) void this.loadDiscord(rid);
    }, REFRESH_MS);
    this.sub = this.route.paramMap.subscribe(async (pm) => {
      // The embedded id wins: when the shell drives this pane the URL still points at
      // the ROOM, not at its members, so the param is absent and reading it first would
      // blank the pane on every navigation.
      const rid = this.roomIdInput ?? pm.get('roomId');
      this.roomId.set(rid);
      if (rid) await this.reload(rid);
    });
    if (typeof window !== 'undefined') {
      window.addEventListener(MATRIX_ROOM_JOINED_EVENT, this.onRoomJoined);
    }
  }

  /** The room view beside this pane joined the room: the roster is readable now. */
  private readonly onRoomJoined = (e: Event): void => {
    const rid = (e as CustomEvent<{ roomId?: string }>).detail?.roomId;
    if (rid && rid === this.roomId()) void this.reload(rid);
  };

  /** Re-load when the shell switches rooms. The paramMap subscription above does not
   *  fire for an embedded pane, because the room id arrives as an INPUT rather than in
   *  the URL — without this the pane would keep showing the first room's members. */
  ngOnChanges(changes: SimpleChanges): void {
    if (changes['roomIdInput'] && this.roomIdInput) {
      this.roomId.set(this.roomIdInput);
      void this.reload(this.roomIdInput);
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    clearInterval(this.timer);
    if (typeof window !== 'undefined') {
      window.removeEventListener(MATRIX_ROOM_JOINED_EVENT, this.onRoomJoined);
    }
  }

  /** Discord is an addition: the list of members never waits for it or fails with it. */
  private async loadDiscord(rid: string): Promise<void> {
    const found = await this.discordPeople.room(rid);
    if (this.roomId() === rid) this.discord.set(found);
  }

  private async reload(rid: string): Promise<void> {
    if (this.loadedRoom !== rid) {
      this.loadedRoom = rid;
      this.discord.set(null);
      this.opened.set(null);
      this.query.set('');
    }
    let members: RoomMember[];
    try {
      members = await this.matrix.joinedMembers(rid);
    } catch (e) {
      if (!(e instanceof MatrixForbiddenError)) throw e;
      if (this.roomId() !== rid) return;
      // A REFUSAL, not an empty room: never show "Members (0)" for it.
      this.members.set([]);
      this.access.set(e.accountLevel ? 'denied' : 'not-member');
      return;
    }
    // STALE-ROOM GUARD: the shell may have switched rooms while this was in flight.
    if (this.roomId() !== rid) return;
    this.access.set('ok');
    this.members.set(members.sort((a, b) => b.powerLevel - a.powerLevel || this.label(a).localeCompare(this.label(b))));
    void this.loadDiscord(rid);
  }
  private loadedRoom: string | null = null;

  toggle(key: string): void {
    this.safetyOpen.set(false);
    this.opened.update((k) => (k === key ? null : key));
  }

  nameOf(r: Row): string {
    return r.member ? this.label(r.member) : r.discord!.name;
  }

  initial(r: Row): string {
    return [...this.nameOf(r).replace(/^[^\p{L}\p{N}]+/u, '')][0]?.toUpperCase() ?? '?';
  }

  /** What is known about being online; nothing is shown when nothing is known. */
  presenceOf(r: Row): string | undefined {
    return r.discord?.status ?? r.member?.presence;
  }

  presenceText(p: string): string {
    return PRESENCE[p] ?? p;
  }

  deviceText(d: DiscordPerson): string {
    return this.extras.on('deviceIcons') ? (d.devices ?? []).map((x) => DEVICE[x] ?? x).join(' and ') : '';
  }

  activityText(a: { kind: string; text: string }): string {
    return (DOING[a.kind] ?? '') + a.text;
  }

  secondLine(r: Row): string {
    const d = r.discord;
    const parts: string[] = [];
    if (d?.account && r.member && !r.member.userId.startsWith('@discord_')) parts.push(`${d.name} on Discord`);
    else if (d?.account) parts.push(`${d.account.username} on the mesh`);
    if (this.extras.on('usernames') && (d || r.member)) parts.push(d ? d.username : r.member!.userId);
    if (d && this.deviceText(d)) parts.push(`on ${this.deviceText(d)}`);
    if (d?.roles.length && this.extras.on('discordRoles')) parts.push(d.roles.map((x) => x.name).join(', '));
    return parts.join(' · ');
  }

  bg(m: RoomMember): string {
    return m.avatarUrl ? `url(${this.matrix.mxcToHttp(m.avatarUrl, { thumbnail: true, w: 24, h: 24 })})` : '';
  }

  /** ANNOUNCED member name for aria-labels (e.g. "Kick {name}") — the ASCII
   *  screenReaderName when present, else the display name / user id. The visible
   *  `.name` span keeps the raw UTF-8 display name. */
  ariaName(m: RoomMember): string {
    return accessibleName(this.label(m), m.screenReaderName);
  }

  /** VISIBLE member name: display name, else localpart — never the full mxid. */
  label(m: RoomMember): string {
    return displayLabel(m.userId, m.displayName);
  }

  powerLabel(level: number): string {
    if (level >= 100) return 'Admin';
    if (level >= 50) return 'Moderator';
    return 'Default';
  }

  async doInvite(): Promise<void> {
    const rid = this.roomId();
    const u = this.inviteUser.trim();
    if (!rid || !u) return;
    this.status.set('');
    try {
      await this.matrix.invite(rid, u);
      // Only a server-ACCEPTED invite clears the input and claims success.
      this.inviteUser = '';
      this.status.set(`Invited ${u}`);
      await this.reload(rid);
    } catch (e: unknown) {
      // ANNOUNCED failure (403 power level / invalid id / server error) — the
      // input keeps its value so the user can correct and retry.
      this.status.set(`Invite failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async doKick(m: RoomMember): Promise<void> {
    const rid = this.roomId();
    if (!rid) return;
    this.status.set('');
    try {
      await this.matrix.kick(rid, m.userId);
      await this.reload(rid);
    } catch (e: unknown) {
      // ANNOUNCED failure: a member whose power level cannot kick the target
      // (homeserver 403) must see the rejection, never a silent refresh.
      this.status.set(`Kick failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
