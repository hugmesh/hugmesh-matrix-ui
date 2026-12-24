import { CAMERA_BODY_BYTES, CAMERA_BODY_FLOATS, CameraBody, Landmark, fingerBends } from './camera-body';

/** Somebody 1.7 m tall who faces the camera, arms hanging, as the body model sees
 *  them: metres around the hips, y down, and their left on the picture's right. */
function person(change: Record<number, [number, number, number]> = {}): { world: Landmark[]; image: Landmark[] } {
  const at: Record<number, [number, number, number]> = {
    0: [0, -0.62, -0.12], 2: [0.03, -0.65, -0.1], 5: [-0.03, -0.65, -0.1], 7: [0.07, -0.63, 0], 8: [-0.07, -0.63, 0],
    11: [0.18, -0.45, 0], 12: [-0.18, -0.45, 0], 13: [0.22, -0.18, 0], 14: [-0.22, -0.18, 0], 15: [0.24, 0.06, 0], 16: [-0.24, 0.06, 0],
    23: [0.1, 0, 0], 24: [-0.1, 0, 0], 25: [0.1, 0.42, 0], 26: [-0.1, 0.42, 0], 27: [0.1, 0.84, 0], 28: [-0.1, 0.84, 0],
    31: [0.1, 0.88, -0.12], 32: [-0.1, 0.88, -0.12], ...change,
  };
  const world = Array.from({ length: 33 }, (_, i) => {
    const [x, y, z] = at[i] ?? [0, 0, 0];
    return { x, y, z, visibility: 0.99 };
  });
  return { world, image: world.map((p) => ({ ...p, x: 0.5 + p.x / 2, y: 0.5 + p.y / 2.2 })) };
}
const STRAIGHT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -50, 1];
const joint = (v: Float32Array, i: number) => [...v.slice(7 + i * 4, 11 + i * 4)].map((n) => +n.toFixed(2));
const [SHOULDER_L, WRIST_L, WRIST_R, KNEE_L, ANKLE_L] = [3, 7, 8, 9, 11];

describe('CameraBody (a webcam moves the character)', () => {
  it('has the size that the room expects', () => {
    expect(CAMERA_BODY_FLOATS).toBe(101);
    expect(CAMERA_BODY_BYTES).toBe(404);
  });

  it('nobody there: nothing', () => {
    expect(new CameraBody().read({}, 0)).toBeNull();
  });

  it('a whole person stands on the floor, their left hand on their left', () => {
    const v = new CameraBody().read({ ...person(), faceMatrix: STRAIGHT }, 0)!;
    expect(v[1]).toBeCloseTo(0.84 + 0.65 + 0.08, 1); // eyes
    expect([...v.slice(3, 7)]).toEqual([0, 0, 0, 1]);
    expect(joint(v, ANKLE_L)).toEqual([0.1, 0.08, 0, 1]);
    expect(joint(v, WRIST_L)[0]).toBeGreaterThan(0);
    expect(joint(v, WRIST_R)[0]).toBeLessThan(0);
  });

  it('a hand held towards the camera comes forward', () => {
    const v = new CameraBody().read(person({ 15: [0.1, -0.4, -0.5] }), 0)!;
    expect(joint(v, WRIST_L)[2]).toBeCloseTo(0.5, 1);
  });

  it('at a desk the legs are unknown and the body is upright', () => {
    const p = person();
    for (const i of [23, 24, 25, 26, 27, 28]) {
      p.image[i].y = 1.4;
    }
    const v = new CameraBody().read({ ...p, faceMatrix: STRAIGHT }, 0)!;
    expect(joint(v, KNEE_L)[3]).toBe(0);
    expect(joint(v, SHOULDER_L)[1]).toBeCloseTo(1.37, 1);
    expect(v[1]).toBeCloseTo(1.57, 1);
  });

  it('at a desk, leaning towards the screen leans the character', () => {
    const body = new CameraBody();
    const p = person();
    p.image[23].y = p.image[24].y = 1.4;
    const before = joint(body.read(p, 0)!, SHOULDER_L)[2];
    for (const q of p.image) {
      q.x = 0.5 + (q.x - 0.5) * 1.5;
    }
    let v!: Float32Array;
    for (let t = 33; t < 600; t += 33) {
      v = body.read(p, t)!;
    }
    expect(joint(v, SHOULDER_L)[2] - before).toBeGreaterThan(0.08);
  });

  it('only a face: the head turns, the rest is unknown', () => {
    const a = 0.5;
    const right = [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, -50, 1];
    const v = new CameraBody().read({ faceMatrix: right }, 0)!;
    expect(v[4]).toBeCloseTo(Math.sin(a / 2), 3);
    expect(joint(v, SHOULDER_L)[3]).toBe(0);
  });

  it('tells a fist from an open hand', () => {
    const hand = (bend: number): Landmark[] => {
      const out: Landmark[] = [{ x: 0, y: 0, z: 0 }];
      for (let f = 0; f < 5; f++) {
        let [y, z, turn] = [0, 0, 0];
        for (let j = 0; j < 4; j++) {
          y -= Math.cos(turn) * 0.03;
          z -= Math.sin(turn) * 0.03;
          out.push({ x: (f - 2) * 0.001, y, z });
          turn += bend;
        }
      }
      return out;
    };
    expect(Math.max(...fingerBends(hand(0)))).toBeLessThan(0.1);
    expect(Math.min(...fingerBends(hand(1.4)))).toBeGreaterThan(0.6);
  });
});
