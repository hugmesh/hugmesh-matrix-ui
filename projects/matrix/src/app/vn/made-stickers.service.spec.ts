import { MadeStickersService } from './made-stickers.service';

describe('MadeStickersService', () => {
  const answer = (rows: unknown, type = 'image/png') => spyOn(window, 'fetch').and.callFake(((url: string) => Promise.resolve(
    url.endsWith('/body') ? new Response(new Blob(['x'], { type })) : new Response(JSON.stringify(rows)))) as never);

  it('lists the stickers that were not refused, with their pictures', async () => {
    answer([{ id: 'a', label: 'happy', status: 'PENDING' }, { id: 'b', label: 'sad', status: 'REJECTED' }]);
    expect((await new MadeStickersService().list()).map((s) => [s.id, s.label])).toEqual([['a', 'happy']]);
  });

  it('gives none for a picture that can carry scripts, or without an answer', async () => {
    const f = answer([{ id: 'a', status: 'ACTIVE' }], 'image/svg+xml');
    expect(await new MadeStickersService().list()).toEqual([]);
    f.and.rejectWith(new Error('offline'));
    expect(await new MadeStickersService().list()).toEqual([]);
  });
});
