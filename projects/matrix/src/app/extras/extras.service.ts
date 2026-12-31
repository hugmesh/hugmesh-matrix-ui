import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

const BFF: string = (globalThis as any).__HUG_BFF_URL__ ?? '';
const PREFS = '/bff/user/preferences';
const STORAGE_KEY = 'hug.matrix.extras.v1';
/** Not an extra of the look of the chat, but what others may see; kept on the account only. */
const SHOW_LINK = 'discord.show-link';

/** The optional extras of the chat: on or off, each member for themselves, saved to their account. */
export const EXTRAS = [
  { id: 'deviceIcons', group: 'People', on: true, label: 'Show devices', help: 'Whether somebody on Discord is on a computer, a phone or the web.' },
  { id: 'onlineCount', group: 'People', on: true, label: 'Count who is online', help: 'Above the list of members.' },
  { id: 'discordRoles', group: 'People', on: false, label: 'Show Discord roles in the list', help: 'Without opening a person first.' },
  { id: 'usernames', group: 'People', on: false, label: 'Show usernames next to names', help: 'For people who changed the name they show.' },
  { id: 'nameColors', group: 'People', on: false, label: 'Give everybody a name colour', help: 'The same person always has the same colour.' },
  { id: 'messageTimes', group: 'Messages', on: false, label: 'Show the time of every message', help: '' },
  { id: 'hidePictures', group: 'Messages', on: false, label: 'Hide pictures and videos until I ask', help: 'Stickers stay visible.' },
  { id: 'letterCount', group: 'Writing', on: false, label: 'Count letters while I write', help: 'Discord allows 2000 in one message.' },
  { id: 'cleanLinks', group: 'Writing', on: false, label: 'Remove tracking from links I send', help: 'Takes out the parts that only tell a site who shared the link.' },
  { id: 'randomFileNames', group: 'Writing', on: false, label: 'Give files I send a random name', help: 'The ending, such as .png, stays.' },
  { id: 'hideTyping', group: 'Writing', on: false, label: 'Do not show that I am typing', help: '' },
] as const;

export type ExtraId = (typeof EXTRAS)[number]['id'];
type Switches = Record<ExtraId, boolean>;

const DEFAULTS = Object.fromEntries(EXTRAS.map((e) => [e.id, e.on])) as Switches;

function read(raw: unknown, key: (id: ExtraId) => string): Partial<Switches> {
  const out: Partial<Switches> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const e of EXTRAS) {
    const v = (raw as Record<string, unknown>)[key(e.id)];
    if (v === true || v === 'true') out[e.id] = true;
    else if (v === false || v === 'false') out[e.id] = false;
  }
  return out;
}

@Injectable({ providedIn: 'root' })
export class ExtrasService {
  private readonly http = inject(HttpClient, { optional: true });
  readonly all = signal<Switches>({ ...DEFAULTS, ...this.local() });
  /** null: not known, so the switch is not offered. */
  readonly showLink = signal<boolean | null>(null);
  readonly error = signal('');
  private loaded = false;

  on(id: ExtraId): boolean {
    return this.all()[id];
  }

  /** Take over what the account has saved, once. */
  async load(): Promise<void> {
    if (this.loaded || !this.http) return;
    this.loaded = true;
    try {
      const raw = await firstValueFrom(this.http.get<Record<string, string>>(BFF + PREFS, { withCredentials: true }));
      this.all.set({ ...this.all(), ...read(raw, (id) => `matrix.extra.${id}`) });
      this.showLink.set(raw?.[SHOW_LINK] === 'true');
      this.keep();
    } catch {
      this.loaded = false; // signed out or offline: what this browser knows stays
    }
  }

  async set(id: ExtraId, value: boolean): Promise<void> {
    this.all.set({ ...this.all(), [id]: value });
    this.keep();
    await this.save(`matrix.extra.${id}`, value, 'Could not save that to your account. It works here, but not on your other devices.');
  }

  /** What others may see is only shown as changed once the server has it. */
  async setShowLink(value: boolean): Promise<void> {
    const before = this.showLink();
    this.showLink.set(value);
    if (!await this.save(SHOW_LINK, value, 'That could not be saved, so nothing changed.')) this.showLink.set(before);
  }

  private async save(key: string, value: boolean, problem: string): Promise<boolean> {
    if (!this.http) return false;
    try {
      await firstValueFrom(this.http.put(BFF + PREFS, { key, value: String(value) }, { withCredentials: true }));
      this.error.set('');
      return true;
    } catch {
      this.error.set(problem);
      return false;
    }
  }

  private keep(): void {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.all())); } catch { /* storage unavailable */ }
  }

  private local(): Partial<Switches> {
    try { return read(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'), (id) => id); } catch { return {}; }
  }
}
