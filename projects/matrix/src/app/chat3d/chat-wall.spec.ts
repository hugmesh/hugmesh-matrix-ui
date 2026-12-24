import { TimelineEvent } from '../matrix.service';
import { imageMime } from '../vn/character-picture.service';
import { chatLines, drawChatWall, wrap } from './chat-wall';
import { surfacePicture, videoStill } from './surface-picture';

const NAMES: Record<string, string> = { '@ana:t': 'Ana', '@bo:t': 'Bo' };
const nameOf = (id: string) => NAMES[id] ?? '';

function event(eventId: string, sender: string, body: string, over: Partial<TimelineEvent> = {}): TimelineEvent {
  return {
    eventId, roomId: '!r:t', type: 'm.room.message', sender, originServerTs: 0,
    msgtype: 'm.text', body, content: { msgtype: 'm.text', body }, ...over,
  };
}

function edit(eventId: string, sender: string, target: string, body: string): TimelineEvent {
  return event(eventId, sender, `* ${body}`, {
    content: { 'm.new_content': { body }, 'm.relates_to': { rel_type: 'm.replace', event_id: target } },
  });
}

describe('the chat on the wall of the 3D room', () => {
  it('shows the last messages, oldest first, by name', () => {
    expect(chatLines([event('$2', '@bo:t', 'hi\nana'), event('$1', '@ana:t', 'hello')], nameOf)).toEqual([
      { name: 'Ana', text: 'hello' }, { name: 'Bo', text: 'hi ana' },
    ]);
    expect(chatLines([event('$1', '@cleo:t', 'hey')], nameOf)[0].name).toBe('cleo');
  });

  it('shows the newest edit by the author, and nobody else\'s', () => {
    const lines = chatLines([
      edit('$5', '@bo:t', '$1', 'forged'),
      edit('$4', '@ana:t', '$1', 'third'),
      edit('$3', '@ana:t', '$1', 'second'),
      event('$1', '@ana:t', 'first'),
    ], nameOf);
    expect(lines).toEqual([{ name: 'Ana', text: 'third' }]);
  });

  it('leaves out what was removed and what is no message, and names what cannot be read', () => {
    const lines = chatLines([
      event('$5', '@ana:t', 'cat.png', { msgtype: 'm.image' }),
      event('$4', '@ana:t', '', { type: 'm.room.encrypted', content: {} }),
      event('$3', '@ana:t', '', { type: 'm.room.member' }),
      event('$2', '@ana:t', 'gone', { redacted: true }),
    ], nameOf);
    expect(lines.map((l) => l.text)).toEqual(['(encrypted message)', '(picture) cat.png']);
  });

  it('cuts a very long message', () => {
    expect([...chatLines([event('$1', '@ana:t', '😀'.repeat(500))], nameOf)[0].text].length).toBe(221);
  });

  it('wraps to the width, also a word longer than a row, and starts after the name', () => {
    const measure = (s: string) => s.length;
    expect(wrap('aa bb cc', 5, measure)).toEqual(['aa bb', 'cc']);
    expect(wrap('abcdefgh', 3, measure)).toEqual(['abc', 'def', 'gh']);
    expect(wrap('aa bb cc', 5, measure, 3)).toEqual(['aa', 'bb cc']);
    expect(wrap('abcd', 5, measure, 3)).toEqual(['', 'abcd']);
  });

  it('draws a picture the game can read, small enough to send often', async () => {
    const lines = Array.from({ length: 10 }, (_, i) => ({ name: `Person ${i}`, text: 'words and 😀 '.repeat(8) }));
    const picture = (await drawChatWall('Room', lines))!;
    expect(imageMime(picture)).toBe('image/png');
    expect(picture.byteLength).toBeLessThan(400_000);
    expect(await drawChatWall('Empty', [])).toBeTruthy();
  });
});

describe('pictures for the surfaces of the 3D room', () => {
  async function png(width: number, height: number): Promise<ArrayBuffer> {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [width, height];
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#ff0000';
    c.fillRect(0, 0, width, height);
    return new Promise((done) => canvas.toBlob((b) => done(b!.arrayBuffer()), 'image/png'));
  }

  it('fits an upright picture onto a wide screen without stretching it', async () => {
    const out = (await surfacePicture(await png(300, 600), 'screen-1'))!;
    expect(imageMime(out)).toBe('image/jpeg');
    const bitmap = await createImageBitmap(new Blob([out]));
    expect([bitmap.width, bitmap.height]).toEqual([1600, 900]);
    const canvas = new OffscreenCanvas(1600, 900);
    const c = canvas.getContext('2d')!;
    c.drawImage(bitmap, 0, 0);
    expect(c.getImageData(800, 450, 1, 1).data[0]).toBeGreaterThan(200);
    expect(c.getImageData(560, 450, 1, 1).data[0]).toBeLessThan(40);
    expect(c.getImageData(600, 5, 1, 1).data[0]).toBeGreaterThan(200);
  });

  it('gives up quietly on what is no picture and no video', async () => {
    expect(await surfacePicture(new Uint8Array([1, 2, 3]).buffer, 'table-1')).toBeNull();
    expect(await videoStill(new Blob(['no']))).toBeNull();
  });
});
