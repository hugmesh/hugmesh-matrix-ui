import { TestBed } from '@angular/core/testing';
import { CharacterPackService, USER_EMOTES_TYPE, framesOf } from './character-pack.service';
import { MatrixService } from '../matrix.service';

/** Minimal MatrixService stub: account data only. */
class MatrixStub {
  getAccountData = jasmine.createSpy('getAccountData').and.resolveTo(null);
  getAccountDataForUpdate = jasmine.createSpy('getAccountDataForUpdate').and.resolveTo(null);
  setAccountData = jasmine.createSpy('setAccountData').and.resolveTo(true);
}

const VALID_PACK = {
  pack: { display_name: 'Aria', usage: ['sticker'] },
  images: {
    neutral: { url: 'mxc://snap/neu', body: 'neutral face', usage: ['sticker'] },
    happy: { url: 'mxc://snap/hap', body: 'happy face' },
    // a bad entry (no mxc url) must be dropped, not throw
    broken: { url: 'http://evil/x' },
    alsoBroken: { body: 'no url' },
  },
};

describe('CharacterPackService', () => {
  let svc: CharacterPackService;
  let matrix: MatrixStub;

  beforeEach(() => {
    matrix = new MatrixStub();
    TestBed.configureTestingModule({
      providers: [
        CharacterPackService,
        { provide: MatrixService, useValue: matrix },
      ],
    });
    svc = TestBed.inject(CharacterPackService);
  });

  it('parses an MSC2545 im.ponies.user_emotes pack, dropping non-mxc entries', async () => {
    matrix.getAccountData.and.resolveTo(VALID_PACK);
    const pack = await svc.resolveCharacterPack('@aria:test');

    expect(matrix.getAccountData).toHaveBeenCalledWith('@aria:test', USER_EMOTES_TYPE);
    expect(pack).not.toBeNull();
    expect(Object.keys(pack!.images).sort()).toEqual(['happy', 'neutral']);
    expect(pack!.images['neutral'].url).toBe('mxc://snap/neu');
    expect(pack!.images['happy'].body).toBe('happy face');
    expect(pack!.pack.display_name).toBe('Aria');
  });

  it('imageFor picks the requested expression, else falls back to neutral, else null', async () => {
    matrix.getAccountData.and.resolveTo(VALID_PACK);
    const pack = await svc.resolveCharacterPack('@aria:test');

    expect(svc.imageFor(pack, 'happy')!.url).toBe('mxc://snap/hap');
    // absent expression → neutral frame
    expect(svc.imageFor(pack, 'smug')!.url).toBe('mxc://snap/neu');
    expect(svc.imageFor(null, 'happy')).toBeNull();
  });

  it('caches per-userId within the TTL — a second resolve does not refetch', async () => {
    matrix.getAccountData.and.resolveTo(VALID_PACK);
    await svc.resolveCharacterPack('@aria:test');
    await svc.resolveCharacterPack('@aria:test');
    expect(matrix.getAccountData).toHaveBeenCalledTimes(1);
  });

  it('de-dupes concurrent in-flight resolves for the same user', async () => {
    matrix.getAccountData.and.resolveTo(VALID_PACK);
    const [a, b] = await Promise.all([
      svc.resolveCharacterPack('@aria:test'),
      svc.resolveCharacterPack('@aria:test'),
    ]);
    expect(a).toBe(b);
    expect(matrix.getAccountData).toHaveBeenCalledTimes(1);
  });

  it('fail-soft: a missing pack (null account-data) resolves to null, never throws', async () => {
    matrix.getAccountData.and.resolveTo(null);
    const pack = await svc.resolveCharacterPack('@nobody:test');
    expect(pack).toBeNull();
  });

  it('fail-soft: a pack with no usable images resolves to null', async () => {
    matrix.getAccountData.and.resolveTo({ images: { x: { url: 'http://no' } }, pack: {} });
    expect(await svc.resolveCharacterPack('@empty:test')).toBeNull();
  });

  it('fail-soft: an account-data error resolves to null (and is cached as null)', async () => {
    matrix.getAccountData.and.rejectWith(new Error('network'));
    const pack = await svc.resolveCharacterPack('@boom:test');
    expect(pack).toBeNull();
    // cached-null: a second call does not retry within the TTL
    await svc.resolveCharacterPack('@boom:test');
    expect(matrix.getAccountData).toHaveBeenCalledTimes(1);
  });

  it('resolveCharacterPack("") short-circuits to null without a fetch', async () => {
    expect(await svc.resolveCharacterPack('')).toBeNull();
    expect(matrix.getAccountData).not.toHaveBeenCalled();
  });

  it('invalidate forces a refetch on the next resolve', async () => {
    matrix.getAccountData.and.resolveTo(VALID_PACK);
    await svc.resolveCharacterPack('@aria:test');
    svc.invalidate('@aria:test');
    await svc.resolveCharacterPack('@aria:test');
    expect(matrix.getAccountData).toHaveBeenCalledTimes(2);
  });

  const cat = { url: 'mxc://snap/cat', body: 'cat', usage: ['sticker'] };
  const stored = () => matrix.setAccountData.calls.mostRecent().args[2];

  it('adds a sticker to an empty pack and to one with other content, keeping all of it', async () => {
    await svc.addSticker('@a:t', 'Party Cat!', cat);
    expect(stored()).toEqual({ images: { 'party-cat': cat } });
    const before = { ...VALID_PACK, other: 1 };
    matrix.getAccountDataForUpdate.and.resolveTo(before);
    await svc.addSticker('@a:t', 'Party Cat!', cat);
    expect(stored()).toEqual({ ...before, images: { ...VALID_PACK.images, 'party-cat': cat } });
  });

  it('never takes a name in use, nor the name of an expression', async () => {
    matrix.getAccountDataForUpdate.and.resolveTo({ images: { cat: cat, 'cat-2': cat } });
    await svc.addSticker('@a:t', 'cat', cat);
    expect(Object.keys(stored().images)).toEqual(['cat', 'cat-2', 'cat-3']);
    await svc.addSticker('@a:t', 'Happy', cat);
    expect(Object.keys(stored().images)).toContain('happy-2');
    await svc.addSticker('@a:t', '***', cat);
    expect(Object.keys(stored().images)).toContain('sticker');
  });

  it('removes one sticker only', async () => {
    matrix.getAccountDataForUpdate.and.resolveTo(VALID_PACK);
    await svc.removeSticker('@a:t', 'happy');
    expect(Object.keys(stored().images)).toEqual(['neutral', 'broken', 'alsoBroken']);
  });

  it('writes nothing when the pack could not be read, and fails when it was not stored', async () => {
    matrix.getAccountDataForUpdate.and.rejectWith(new Error('502'));
    await expectAsync(svc.addSticker('@a:t', 'cat', cat)).toBeRejected();
    expect(matrix.setAccountData).not.toHaveBeenCalled();
    matrix.getAccountDataForUpdate.and.resolveTo(null);
    matrix.setAccountData.and.resolveTo(false);
    await expectAsync(svc.addSticker('@a:t', 'cat', cat)).toBeRejected();
  });
});

describe('a sticker that is a drawing', () => {
  it('gives scenes, calls and games its picture', () => {
    const pack = { pack: {}, images: { happy: { url: 'mxc://s/svg', info: { mimetype: 'image/svg+xml', thumbnail_url: 'mxc://s/png' } } } };
    expect(framesOf(pack).happy).toBe('mxc://s/png');
    expect(CharacterPackService.prototype.imageFor(pack, 'happy')?.url).toBe('mxc://s/png');
  });
});
