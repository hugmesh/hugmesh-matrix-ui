import { MeshUserPickerComponent } from './mesh-user-picker.component';
import { Component, ElementRef, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatrixService, MatrixRoom, PendingInvite } from './matrix.service';
import { SessionService } from './session.service';
import { mountRoute } from './mount-route';
import { displayLabel } from './display-label';
import { LookRootDirective } from './look/look-root.directive';

/**
 * Element Web LeftPanel / RoomList. Lists joined rooms grouped into Rooms vs
 * People (DMs via m.direct), shows avatar / name / last-message preview /
 * unread badge, and offers create-room, start-DM and join-by-alias controls.
 */
@Component({
  selector: 'hug-room-list',
  // Look root: the member's general look (theme, light/dark, text size...) applies here.
  hostDirectives: [LookRootDirective],
  standalone: true,
  imports: [CommonModule, FormsModule, MeshUserPickerComponent],
  templateUrl: './room-list.component.html',
  styleUrl: './room-list.component.scss',
})
export class RoomListComponent implements OnInit {
  /** This remote's mount point — in-app links resolve against it
   *  (see mount-route.ts: absolute links bounce out of the remote). */
  readonly mount = mountRoute();
  private readonly matrix = inject(MatrixService);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Optionally fed by the host shell so the list reuses the sync data. */
  @Input() rooms = signal<MatrixRoom[]>([]);
  @Input() selectedRoomId: string | null = null;
  @Output() roomSelected = new EventEmitter<MatrixRoom>();
  @Output() roomsChanged = new EventEmitter<MatrixRoom[]>();

  readonly showCreate = signal(false);
  readonly showDm = signal(false);

  /** "+ Room": open or close the form, and bring a newly opened form into view with focus on its
   *  first field. The form renders below the help text inside a scrolling column, so before this a
   *  click looked like it did nothing (the form was below the fold, most visibly on a phone). */
  toggleCreate(): void {
    this.showCreate.set(!this.showCreate());
    if (this.showCreate()) this.revealForm('[data-testid="dialog-create-room"]');
  }

  /** "+ DM": same, for the start-a-direct-message form. */
  toggleDm(): void {
    this.showDm.set(!this.showDm());
    if (this.showDm()) this.revealForm('form[aria-label="Start direct message"]');
  }

  private revealForm(selector: string): void {
    setTimeout(() => {
      const form = this.host.nativeElement.querySelector<HTMLElement>(selector);
      if (!form) return;
      form.scrollIntoView({ block: 'nearest' });
      form.querySelector<HTMLElement>('input,select,textarea')?.focus({ preventScroll: true });
    }, 0);
  }
  /** Flips true once Create is submitted so the required-name error + aria-invalid
   *  only show after an attempt, not on first render (WCAG 3.3.1). */
  readonly submittedCreate = signal(false);

  // ── SOCIAL LOCAL-ONLY (matrix_domainlocked) enforcement surface ──
  /** Additive domain-lock restriction marker (SessionService contract): when
   *  present, the join-by-alias + start-DM federation targets are steered
   *  LOCAL-ONLY with why-helptext, while local interaction stays fully usable.
   *  Defence-in-depth — the homeserver MRF still force-locals server-side. */
  readonly domainLocked = computed(() => this.session.isMatrixDomainLocked());
  /** ANNOUNCED join failure / federation-rejection notice (role=alert). */
  readonly joinError = signal('');
  /** ANNOUNCED start-DM failure / federation-rejection notice (role=alert). */
  readonly dmError = signal('');
  /** ANNOUNCED create-room failure notice (role=alert): a malformed invitee,
   *  a domain-lock rejection, or the server refusing the create. Distinct from
   *  the required-name validation error (create-room-error) — before this, a
   *  server rejection silently swallowed the whole dialog state. */
  readonly createError = signal('');

  // ── Pending invites (rooms.invite — the invitee's side of an invite) ──
  /** The caller's pending room invites, loaded via a one-shot sync parse. */
  readonly invites = signal<PendingInvite[]>([]);
  /** ANNOUNCED accept/decline failure notice (role=alert). */
  readonly inviteError = signal('');

  /** WHY-helptext for the domain-lock restriction, reused by the notices. */
  get lockWhy(): string {
    return 'Your account is domain-locked: only rooms and people on your own server are reachable, so cross-domain (federation) targets are unavailable.';
  }
  joinAlias = '';
  newName = '';
  newTopic = '';
  newAlias = '';
  newPreset: 'private_chat' | 'public_chat' | 'trusted_private_chat' = 'private_chat';
  /** Optional comma/whitespace-separated Matrix ids to invite AT room creation
   *  (createRoom's `invite` array) — without this, making a group chat was two
   *  disconnected steps (create, then invite one-by-one from room settings). */
  newInvites = '';
  dmUser = '';

  readonly people = computed(() => this.rooms().filter((r) => r.isDirect));
  readonly groups = computed(() => this.rooms().filter((r) => !r.isDirect));

  async ngOnInit(): Promise<void> {
    // Pending invites load regardless of whether the host fed the joined
    // rooms — an invited-but-not-joined room appears in NEITHER list.
    void this.loadInvites();
    if (!this.rooms().length) await this.reload();
  }

  private async reload(): Promise<void> {
    const rooms = await this.matrix.joinedRoomsDetailed();
    this.rooms.set(rooms);
    this.roomsChanged.emit(rooms);
  }

  /** Refresh the pending-invite rows (fail-soft — an error, or a host
   *  embedding a partial service stub, leaves the section hidden rather than
   *  blocking the joined-room list). */
  private async loadInvites(): Promise<void> {
    try {
      const invites = (await this.matrix.pendingInvites?.()) ?? [];
      this.invites.set(invites);
      // An inviter whose own member event was not in the stripped state has
      // no name yet: look their profile up (fail-soft) so the row can say who.
      const unnamed = invites.filter((i) => i.inviter && !i.inviterName).map((i) => i.inviter!);
      if (unnamed.length) void this.matrix.resolveDisplayNames?.(unnamed)?.catch(() => undefined);
    } catch { /* fail-soft: no invite section */ }
  }

  /** Who invited: the inviter's display name (invite_state, else a profile
   *  lookup), else their localpart — never the bare `@local:server`. */
  inviterLabel(inv: PendingInvite): string {
    return displayLabel(inv.inviter, inv.inviterName || this.matrix.displayNameOf?.(inv.inviter));
  }

  /** Accept a pending invite: join the room, drop its row locally, then
   *  refresh the joined lists so the room moves into Rooms/People. The local
   *  drop is authoritative — the server acknowledged the join, so the invite
   *  is resolved; re-fetching pendingInvites() here could race a lagging sync
   *  and resurrect the row (decline uses the same local-drop rule). Failures
   *  are ANNOUNCED. */
  async acceptInvite(inv: PendingInvite): Promise<void> {
    this.inviteError.set('');
    try {
      await this.matrix.joinRoom(inv.roomId);
      this.invites.update((list) => list.filter((i) => i.roomId !== inv.roomId));
      await this.reload();
    } catch (e: any) {
      this.inviteError.set(`Could not accept the invite to "${inv.name}": ${e?.message ?? e}`);
    }
  }

  /** Decline a pending invite (Matrix decline = leave the invited room).
   *  Failures are ANNOUNCED; the row only disappears on server success. */
  async declineInvite(inv: PendingInvite): Promise<void> {
    this.inviteError.set('');
    try {
      await this.matrix.leaveRoom(inv.roomId);
      this.invites.update((list) => list.filter((i) => i.roomId !== inv.roomId));
    } catch (e: any) {
      this.inviteError.set(`Could not decline the invite to "${inv.name}": ${e?.message ?? e}`);
    }
  }

  inviteBg(inv: PendingInvite): string {
    return inv.avatarUrl ? `url(${this.matrix.mxcToHttp(inv.avatarUrl, { thumbnail: true, w: 24, h: 24 })})` : '';
  }

  trackInvite = (_: number, inv: PendingInvite) => inv.roomId;

  bg(r: MatrixRoom): string {
    return r.avatarUrl ? `url(${this.matrix.mxcToHttp(r.avatarUrl, { thumbnail: true, w: 24, h: 24 })})` : '';
  }

  select(r: MatrixRoom): void {
    this.roomSelected.emit(r);
  }

  /**
   * SINGLE CLICK — swap the room IN PLACE, without leaving the 3-pane shell.
   *
   * <p>The room row is an {@code <a [routerLink]>} to {@code rooms/:roomId}, and it also
   * emitted {@code roomSelected}. Embedded in {@code MatrixChatComponent} BOTH ran: the shell
   * swapped its {@code current()} pane correctly, and then the router replaced the whole
   * 3-pane layout with the standalone {@link RoomViewComponent} — a screen showing just the
   * one room, with the room list gone. The in-place switch was working and being clobbered a
   * frame later, so picking a second room meant going back first.
   *
   * <p>The anchor STAYS an anchor: a real {@code href} is what makes middle-click, ctrl/cmd
   * -click and "Open link in new tab" work, and those are affordances people already have.
   * So a MODIFIED click is never intercepted — only a plain primary click is.
   *
   * <p>When nothing is listening to {@code roomSelected} the link is left alone and navigates
   * normally. That is the standalone {@code /rooms} page, where {@code rooms/:roomId} IS the
   * right destination; it also means an embedder that forgets to bind the output degrades to
   * a working link rather than a dead row.
   */
  onRoomClick(r: MatrixRoom, ev: MouseEvent): void {
    if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    if (this.roomSelected.observed) {
      this.select(r);
      return;
    }
    // Standalone /rooms page: nobody is listening, so rooms/:roomId IS the destination.
    // Navigate through the Router (not the raw href) to keep it an SPA transition.
    void this.router.navigateByUrl(this.roomHref(r));
  }

  /**
   * The room's URL, mount-relative and serialized.
   *
   * <p>Bound as a plain {@code href} rather than a {@code routerLink}, DELIBERATELY.
   * {@code RouterLink.onClick} inspects only the mouse button and modifier keys and then
   * calls {@code navigateByUrl} — it never consults {@code event.defaultPrevented}. So a
   * {@code (click)} handler that merely calls {@code preventDefault()} does NOT stop it: the
   * directive still navigates and still replaces the 3-pane shell with the room-only screen.
   * Owning the click outright is the only way to make in-place selection actually win, and it
   * keeps a real {@code href} so middle-click / ctrl-click / "Open in new tab" still work.
   */
  roomHref(r: MatrixRoom): string {
    return this.router.serializeUrl(
      this.router.createUrlTree(['rooms', r.roomId], { relativeTo: this.mount }),
    );
  }

  /**
   * DOUBLE CLICK — open the room in a NEW TAB.
   *
   * <p>The URL is built with {@code createUrlTree(..., {relativeTo: mount})} rather than
   * hand-assembled: the injected Router is the HOST SHELL's when federated, so a literal
   * {@code /rooms/<id>} matches no shell route and bounces out of Matrix entirely (the
   * mount-route.ts defect). Serializing the mount-relative tree yields
   * {@code /social/matrix/rooms/<id>} under the shell and {@code /rooms/<id>} standalone.
   *
   * <p>The preceding single click has already selected the room in place, so a double click
   * both switches the pane and opens the tab. That is deliberate: suppressing the first click
   * would need a ~250ms timer on EVERY room switch, paying latency on the common action to
   * tidy up the rare one.
   */
  onRoomDblClick(r: MatrixRoom, ev: MouseEvent): void {
    ev.preventDefault();
    // 'noopener' — the new tab must not get a handle on this window via window.opener.
    window.open(this.roomHref(r), '_blank', 'noopener');
  }

  async create(ev: Event): Promise<void> {
    ev.preventDefault();
    this.submittedCreate.set(true);
    this.createError.set('');
    if (!this.newName.trim()) return;
    // Parse the optional invite list: comma/whitespace separated Matrix user
    // ids. A malformed entry is rejected UP FRONT naming the bad value — the
    // homeserver would 400 the whole create otherwise, losing the dialog state
    // with a far less actionable message.
    const invites = this.newInvites.split(/[\s,]+/).map((s) => s.trim()).filter((s) => s.length > 0);
    const bad = invites.find((u) => !u.startsWith('@'));
    if (bad) {
      this.createError.set(`"${bad}" is not a Matrix user id — invitees must look like @user:server.`);
      return;
    }
    // Domain-locked defence-in-depth (mirrors startDm): a PROVABLY cross-domain
    // invitee is rejected up front with the why-notice; the homeserver MRF is
    // the source of truth and enforces the same thing server-side.
    if (this.domainLocked()) {
      for (const u of invites) {
        if (await this.isCrossDomain(u)) {
          this.createError.set(`Cannot invite "${u}" — they are on another server. ${this.lockWhy}`);
          return;
        }
      }
    }
    try {
      await this.matrix.createRoom({
        name: this.newName.trim(),
        topic: this.newTopic.trim() || undefined,
        preset: this.newPreset,
        room_alias_name: this.newAlias.trim() || undefined,
        invite: invites.length ? invites : undefined,
      });
    } catch (e: any) {
      // ANNOUNCED failure — the dialog stays open with its state intact so
      // the user can correct and retry (never silently swallowed).
      this.createError.set(
        `Could not create the room "${this.newName.trim()}": ${e?.message ?? e}.` +
          (this.domainLocked() ? ` ${this.lockWhy}` : ''),
      );
      return;
    }
    this.newName = this.newTopic = this.newAlias = this.newInvites = '';
    this.submittedCreate.set(false);
    this.showCreate.set(false);
    await this.reload();
  }

  async startDm(ev: Event): Promise<void> {
    ev.preventDefault();
    const user = this.dmUser.trim();
    if (!user) return;
    this.dmError.set('');
    // Domain-locked defence-in-depth: a PROVABLY cross-domain DM target is
    // rejected up front with the why-notice (the homeserver MRF is the source
    // of truth and enforces the same thing server-side). Local targets are
    // never blocked here.
    if (this.domainLocked() && (await this.isCrossDomain(user))) {
      this.dmError.set(`Cannot start a direct message with "${user}" — they are on another server. ${this.lockWhy}`);
      return;
    }
    try {
      const roomId = await this.matrix.createRoom({ is_direct: true, invite: [user], preset: 'trusted_private_chat' });
      const me = await this.matrix.whoami();
      if (me) {
        const md = (await this.matrix.getAccountData<Record<string, string[]>>(me, 'm.direct')) ?? {};
        md[user] = [...(md[user] ?? []), roomId];
        await this.matrix.setAccountData(me, 'm.direct', md);
      }
      this.dmUser = '';
      this.showDm.set(false);
      await this.reload();
    } catch (e: any) {
      // ANNOUNCED failure — for a domain-locked caller the server-side
      // rejection is explained by the lock (never silently swallowed).
      this.dmError.set(
        `Could not start a direct message with "${user}": ${e?.message ?? e}.` +
          (this.domainLocked() ? ` ${this.lockWhy}` : ''),
      );
    }
  }

  async joinByAlias(): Promise<void> {
    const a = this.joinAlias.trim();
    if (!a) return;
    this.joinError.set('');
    // Domain-locked defence-in-depth: a PROVABLY cross-domain alias/id is
    // rejected up front with the why-notice; otherwise the join is attempted
    // and a server-side rejection is announced (the homeserver MRF decides).
    if (this.domainLocked() && (await this.isCrossDomain(a))) {
      this.joinError.set(`"${a}" is on another server. ${this.lockWhy}`);
      return;
    }
    try {
      await this.matrix.joinRoom(a);
      this.joinAlias = '';
      await this.reload();
    } catch (e: any) {
      this.joinError.set(
        `Could not join "${a}": ${e?.message ?? e}.` + (this.domainLocked() ? ` ${this.lockWhy}` : ''),
      );
    }
  }

  /** True when the target's server part is KNOWN to differ from the caller's
   *  own homeserver. Unknowable cases (no server part, whoami unavailable)
   *  return false so the defence-in-depth gate never blocks a local action. */
  private async isCrossDomain(target: string): Promise<boolean> {
    const targetServer = this.serverOf(target);
    if (!targetServer) return false;
    const me = await this.matrix.whoami().catch(() => null);
    const myServer = me ? this.serverOf(me) : null;
    return !!myServer && targetServer !== myServer;
  }

  /** The server part of a Matrix id/alias (`@u:server` / `#a:server` / `!r:server`). */
  private serverOf(id: string): string | null {
    const i = id.indexOf(':');
    return i > 0 ? id.slice(i + 1) : null;
  }
}
