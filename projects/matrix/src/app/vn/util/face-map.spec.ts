import { FaceMap, cleanFace, readFace, writeFace } from './face-map';

/** A real, tiny PNG. */
export async function pngBlob(width = 40, height = 80): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return new Promise(resolve => canvas.toBlob(b => resolve(b!), 'image/png'));
}

const FACE: FaceMap = { mouth: [0.4, 0.3, 0.2, 0.02], eyes: [[0.3, 0.2, 0.1, 0.05]], line: '#112233', skin: '#ddaa88' };

describe('face note', () => {
  it('survives a round trip through a PNG that still decodes', async () => {
    const png = await writeFace(await pngBlob(), FACE);
    expect(readFace(await png.arrayBuffer())).toEqual({ face: FACE, aspect: 0.5 });
    const image = await createImageBitmap(png);
    expect([image.width, image.height]).toEqual([40, 80]);
  });

  it('is absent from an ordinary PNG, and from anything that is not one', async () => {
    expect(readFace(await (await pngBlob()).arrayBuffer())).toBeNull();
    expect(readFace(new ArrayBuffer(0))).toBeNull();
    const other = new Blob(['not a png at all, but quite long enough to look at']);
    expect(await writeFace(other, FACE)).toBe(other);
    expect(readFace(await other.arrayBuffer())).toBeNull();
  });

  it('reads a cut-off file without failing', async () => {
    const whole = await (await writeFace(await pngBlob(), FACE)).arrayBuffer();
    for (let length = 0; length < 200; length += 7) {
      expect(() => readFace(whole.slice(0, length))).not.toThrow();
    }
  });

  it('refuses a mouth outside the picture and colours that are not colours', () => {
    const raw = { v: 1, ...FACE };
    expect(cleanFace(raw)).toEqual(FACE);
    for (const mouth of [[0.9, 0.3, 0.2, 0.02], [0.4, 0.3, 0, 0.02], [0.4, NaN, 0.2, 0.02], [1, 2], 'x', null]) {
      expect(cleanFace({ ...raw, mouth })).toBeNull();
    }
    expect(cleanFace({ ...raw, v: 2 })).toBeNull();
    const loose = cleanFace({ ...raw, line: 'url(x)', skin: '#fff', eyes: [[2, 2, 2, 2], ...FACE.eyes] })!;
    expect(loose).toEqual({ ...FACE, line: '#2f2f2f', skin: null });
  });
});
