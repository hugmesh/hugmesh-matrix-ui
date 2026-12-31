import { TestBed } from '@angular/core/testing';
import { MatrixService } from '../matrix.service';
import { CharacterPictureService, imageMime } from './character-picture.service';
import { writeFace } from './util/face-map';
import { pngBlob } from './util/face-map.spec';

describe('CharacterPictureService', () => {
  const matrix = {
    fetchMediaBytes: jasmine.createSpy('fetchMediaBytes'),
    fetchMediaObjectUrl: jasmine.createSpy('fetchMediaObjectUrl'),
  };
  let service: CharacterPictureService;

  beforeEach(() => {
    matrix.fetchMediaBytes.and.resolveTo(null);
    matrix.fetchMediaObjectUrl.and.resolveTo('blob:thumb');
    TestBed.configureTestingModule({ providers: [{ provide: MatrixService, useValue: matrix }] });
    service = TestBed.inject(CharacterPictureService);
  });

  it('loads a PNG in full, with its face', async () => {
    const png = await writeFace(await pngBlob(), { mouth: [0.4, 0.3, 0.2, 0.02], eyes: [], line: '#112233', skin: null });
    matrix.fetchMediaBytes.and.resolveTo(await png.arrayBuffer());
    const picture = (await service.load('mxc://s/a'))!;
    expect(picture.url).toMatch(/^blob:/);
    expect(picture.face?.face.mouth).toEqual([0.4, 0.3, 0.2, 0.02]);
    URL.revokeObjectURL(picture.url);
  });

  it('shows a thumbnail of anything else, and nothing when that fails too', async () => {
    expect(await service.load('mxc://s/a')).toEqual({ url: 'blob:thumb', face: null });
    matrix.fetchMediaObjectUrl.and.resolveTo('');
    expect(await service.load('mxc://s/a')).toBeNull();
    matrix.fetchMediaBytes.and.rejectWith(new Error('down'));
    expect(await service.load('mxc://s/a')).toBeNull();
  });

  it('loads a GIF in full, because its thumbnail would not move', async () => {
    matrix.fetchMediaBytes.and.resolveTo(new TextEncoder().encode('GIF89a and so on').buffer);
    const picture = (await service.load('mxc://s/a'))!;
    expect(picture.url).toMatch(/^blob:/);
    expect(picture.face).toBeNull();
    URL.revokeObjectURL(picture.url);
  });

  it('knows pictures by their first bytes', () => {
    const of = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0)).buffer;
    expect(imageMime(of('\xff\xd8\xff\xe0 and so on'))).toBe('image/jpeg');
    expect(imageMime(of('RIFF1234WEBPVP8 '))).toBe('image/webp');
    expect(imageMime(of('<svg onload=x>'))).toBeNull();
  });
});
