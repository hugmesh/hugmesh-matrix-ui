import { TimelineEvent } from '../matrix.service';
import { mxidLocalpart } from './chat3d-bridge';

/** The surface id of the monitor that shows the room's chat. Deliberately not in
 *  the scene event's own surfaces: no member can place anything on it. */
export const CHAT_WALL_SURFACE = 'chat';

/** The picture has the shape of the monitor (3.7 m x 2.6 m). */
const WIDTH = 1024;
const HEIGHT = 720;
const MARGIN = 36;
const HEADER = 92;
/** Large: people read it from across the room, some of them in a headset. */
const LINE = 60;
const FONT = '"Noto Sans", "Segoe UI", Roboto, system-ui, sans-serif';
/** LIMIT: characters shown of one message, and messages looked at. */
const MAX_TEXT = 220;
const MAX_MESSAGES = 10;
const NAME_COLOURS = ['#7fd1e0', '#f0b26b', '#a5d88a', '#e59ac8', '#b8a8f5', '#f2d16b'];

export interface ChatLine {
  name: string;
  text: string;
}

/**
 * The last messages of a chat, oldest first. `events` are newest first, as
 * `/messages` pages backwards. Edits show as the message they change, and a
 * removed message is gone.
 */
export function chatLines(events: TimelineEvent[], nameOf: (userId: string) => string): ChatLine[] {
  const edits = new Map<string, string>();
  const lines: ChatLine[] = [];
  for (const e of events) {
    if (e.redacted || lines.length >= MAX_MESSAGES) {
      continue;
    }
    const relation = e.content?.['m.relates_to'];
    if (relation?.rel_type === 'm.replace') {
      const body = e.content['m.new_content']?.body;
      // Only its author can edit a message.
      const key = `${relation.event_id}|${e.sender}`;
      if (typeof body === 'string' && !edits.has(key)) {
        edits.set(key, body);
      }
      continue;
    }
    const text = lineText(e, edits.get(`${e.eventId}|${e.sender}`));
    if (text) {
      lines.push({ name: nameOf(e.sender).slice(0, 40) || mxidLocalpart(e.sender), text });
    }
  }
  return lines.reverse();
}

function lineText(e: TimelineEvent, edited?: string): string {
  if (e.type === 'm.room.encrypted') {
    return '(encrypted message)';
  }
  if (e.type === 'm.sticker') {
    return '(sticker)';
  }
  if (e.type !== 'm.room.message') {
    return '';
  }
  const body = String(edited ?? e.body ?? '').replace(/\s+/g, ' ').trim();
  const kind = { 'm.image': 'picture', 'm.video': 'video', 'm.audio': 'sound', 'm.file': 'file' }[e.msgtype ?? ''];
  const text = kind ? `(${kind}) ${body}` : body;
  const chars = [...text];
  return chars.length > MAX_TEXT ? `${chars.slice(0, MAX_TEXT).join('')}…` : text;
}

/** Break `text` into rows no wider than `width`; a word that is too long breaks. */
export function wrap(text: string, width: number, measure: (s: string) => number, firstIndent = 0): string[] {
  const rows: string[] = [];
  let row = '';
  const room = () => width - (rows.length ? 0 : firstIndent);
  for (const word of text.split(' ')) {
    const joined = row ? `${row} ${word}` : word;
    if (measure(joined) <= room()) {
      row = joined;
      continue;
    }
    if (row || !rows.length && firstIndent) {
      rows.push(row);
      row = '';
    }
    for (const char of word) {
      if (row && measure(row + char) > room()) {
        rows.push(row);
        row = '';
      }
      row += char;
    }
  }
  rows.push(row);
  return rows;
}

/** Draw the monitor's picture. The game has neither the fonts nor the emoji. */
export async function drawChatWall(title: string, lines: ChatLine[]): Promise<ArrayBuffer | null> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const c = canvas.getContext('2d');
  if (!c) {
    return null;
  }
  c.fillStyle = '#141c28';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  c.textBaseline = 'alphabetic';

  let y = HEIGHT - MARGIN;
  if (!lines.length) {
    c.font = `400 40px ${FONT}`;
    c.fillStyle = '#8fa1b5';
    c.fillText('No messages yet', MARGIN, HEADER + 80);
  }
  // From the newest at the bottom upwards, until the monitor is full.
  for (const line of [...lines].reverse()) {
    c.font = `700 42px ${FONT}`;
    const name = `${line.name}: `;
    const indent = Math.min(c.measureText(name).width, WIDTH / 2);
    c.font = `400 42px ${FONT}`;
    const rows = wrap(line.text, WIDTH - MARGIN * 2, (s) => c.measureText(s).width, indent);
    const top = y - (rows.length - 1) * LINE;
    rows.forEach((row, i) => {
      c.fillStyle = '#eef3f8';
      c.fillText(row, MARGIN + (i ? 0 : indent), top + i * LINE);
    });
    c.font = `700 42px ${FONT}`;
    c.fillStyle = NAME_COLOURS[hash(line.name) % NAME_COLOURS.length];
    c.fillText(name, MARGIN, top, indent);
    y = top - LINE - 8;
    if (y < HEADER + LINE) {
      break;
    }
  }

  // Last, over whatever ran up under it.
  c.fillStyle = '#1f3444';
  c.fillRect(0, 0, WIDTH, HEADER);
  c.fillStyle = '#7fd1e0';
  c.fillRect(0, HEADER, WIDTH, 4);
  c.font = `700 46px ${FONT}`;
  c.fillStyle = '#ffffff';
  c.fillText(title, MARGIN, 62, WIDTH - MARGIN * 2);

  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  return blob ? blob.arrayBuffer() : null;
}

function hash(s: string): number {
  let h = 0;
  for (const char of s) {
    h = (h * 31 + char.codePointAt(0)!) >>> 0;
  }
  return h;
}
