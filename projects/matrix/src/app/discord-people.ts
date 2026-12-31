import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { RoomMember } from './matrix.service';
import { localpartOf } from './display-label';

const BFF: string = (globalThis as any).__HUG_BFF_URL__ ?? '';

export interface DiscordPerson {
  id: string;
  name: string;
  username: string;
  /** Their user in this room; null while they have not written or reacted. */
  mxid: string | null;
  in_room: boolean;
  joined_at: string | null;
  roles: { name: string; color: string | null }[];
  /** Only when the bot may see who is online. */
  status?: 'online' | 'idle' | 'dnd' | 'offline';
  devices?: string[];
  activity?: { kind: string; text: string } | null;
  /** Their mesh account, when this viewer may know it. */
  account?: { username: string; matrixLocalpart: string | null } | null;
}

export interface DiscordRoom {
  channel: string;
  server: string;
  presence: boolean;
  more_people: boolean;
  people: DiscordPerson[];
}

/** One line of the list: a member of the room, somebody on Discord who reads along, or both in one. */
export interface Row {
  key: string;
  member?: RoomMember;
  discord?: DiscordPerson;
}

@Injectable({ providedIn: 'root' })
export class DiscordPeopleService {
  private readonly http = inject(HttpClient);

  /** Who on Discord can read this room's channel; null when the room has none, or it cannot be told right now. */
  async room(roomId: string): Promise<DiscordRoom | null> {
    try {
      const r = await firstValueFrom(this.http.get<DiscordRoom>(`${BFF}/bff/user/discord/room-people`,
        { params: { room: roomId }, withCredentials: true }));
      return Array.isArray(r?.people) ? r : null;
    } catch (e) {
      if (e instanceof HttpErrorResponse) return null;
      throw e;
    }
  }
}

/** The room's members, and those who read along on Discord and have not written yet. Somebody known to have both
 *  accounts is one line, not two. */
export function rowsOf(members: RoomMember[], room: DiscordRoom | null): { here: Row[]; reading: Row[] } {
  const byMxid = new Map<string, DiscordPerson>();
  const second = new Set<string>();
  const reading: Row[] = [];
  const mesh = new Map(members.map((m) => [localpartOf(m.userId), m.userId]));
  for (const p of room?.people ?? []) {
    const own = p.account?.matrixLocalpart ? mesh.get(p.account.matrixLocalpart) : undefined;
    if (own) {
      byMxid.set(own, p);
      if (p.mxid) second.add(p.mxid);
    } else if (p.mxid && members.some((m) => m.userId === p.mxid)) {
      byMxid.set(p.mxid, p);
    } else {
      reading.push({ key: 'discord:' + p.id, discord: p });
    }
  }
  const here = members.filter((m) => !second.has(m.userId)).map((m) => ({ key: m.userId, member: m, discord: byMxid.get(m.userId) }));
  return { here, reading };
}
