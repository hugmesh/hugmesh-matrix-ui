/**
 * Turns what the camera models see (a face, 33 body points, up to two hands) into
 * the numbers that the 3D room moves a character with. No picture goes in or out.
 *
 * Runs in the face-track worker, so it must not import anything of Angular's.
 *
 * Space: metres over the floor, the camera on +Z. Somebody who looks into it
 * looks along +Z and has their left hand on +X, which is how the room turns its
 * characters. The numeric twin of the game's `camera_body.gd`.
 */

export interface Landmark { x: number; y: number; z: number; visibility?: number }

export interface Seen {
  /** Column by column, 4 x 4, from the face model. */
  faceMatrix?: ArrayLike<number> | null;
  /** The body in metres around the hips, and in the picture (0..1). */
  world?: Landmark[] | null;
  image?: Landmark[] | null;
  /** Each hand in metres around its own middle, and in the picture. */
  hands?: { world: Landmark[]; image: Landmark[] }[];
}

/** In the order of the game's `XrBody.JOINT_NAMES`. */
const JOINTS = [
  'hips', 'chest', 'neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR',
  'kneeL', 'kneeR', 'ankleL', 'ankleR', 'ballL', 'ballR',
  'middleL', 'middleR', 'indexL', 'indexR', 'littleL', 'littleR',
] as const;
type Joint = (typeof JOINTS)[number];
type V = [number, number, number];
type Q = [number, number, number, number];

const FINGERS = 10;
export const CAMERA_BODY_FLOATS = 7 + JOINTS.length * 4 + FINGERS;
export const CAMERA_BODY_BYTES = CAMERA_BODY_FLOATS * 4;

/** Below this the body model is guessing. */
const SURE = 0.55;
/** Where a standing person of average size has them, in metres. */
const EYES = 1.6;
const SHOULDERS = 1.37;
const HIPS = 0.95;
const ANKLE = 0.08;
/** How far bent fingers bend in all: thumb, then the others. */
const BEND = [1.4, 3.6, 3.6, 3.6, 3.6];
/** Seconds after which another way of sitting before the camera counts as upright. */
const SETTLE = 12;

const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V, b: V): V => add(a, b, -1);
const mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: V): number => Math.hypot(...a);
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => {
  const n = size(a);
  return n > 1e-6 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 1, 0];
};
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
/** The models have y down and z away from the camera. */
const point = (l: Landmark): V => [l.x, -l.y, -l.z];
const within = (l: Landmark | undefined): boolean =>
  !!l && (l.visibility ?? 1) > SURE && l.x > -0.02 && l.x < 1.02 && l.y > -0.02 && l.y < 1.02;

/** The rotation whose columns are x, y and z. */
function rotation(x: V, y: V, z: V): Q {
  const t = x[0] + y[1] + z[2];
  let q: Q;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** How far each finger of a hand is bent, thumb first, 0..1. */
export function fingerBends(hand: Landmark[]): number[] {
  return BEND.map((full, finger) => {
    const chain = finger === 0 ? [1, 2, 3, 4] : [0, 1, 2, 3, 4].map((i) => (i ? finger * 4 + i : 0));
    let total = 0;
    for (let i = 1; i < chain.length - 1; i++) {
      const before = sub(point(hand[chain[i]]), point(hand[chain[i - 1]]));
      const after = sub(point(hand[chain[i + 1]]), point(hand[chain[i]]));
      total += Math.acos(clamp(dot(unit(before), unit(after)), -1, 1));
    }
    return clamp(total / full, 0, 1);
  });
}

export class CameraBody {
  private readonly at = new Map<Joint | 'eyes', V>();
  private turn: Q | null = null;
  private bends: number[] = new Array(FINGERS).fill(-1);
  private last = 0;
  /** Where the shoulders usually are in the picture, and how wide: sitting upright. */
  private rest: { x: number; wide: number } | null = null;

  /** The person right now, or null when neither face nor shoulders are seen. */
  read(seen: Seen, nowMs: number): Float32Array | null {
    const dt = clamp((nowMs - this.last) / 1000, 0.001, 1);
    if (dt >= 1) {
      this.at.clear(); // somebody new, perhaps
      this.turn = null;
      this.rest = null;
    }
    const { world, image } = seen;
    const body = !!world && !!image && world.length >= 33 && within(image[11]) && within(image[12]);
    const face = seen.faceMatrix && seen.faceMatrix.length >= 16 ? seen.faceMatrix : null;
    if (!body && !face) {
      return null;
    }
    this.last = nowMs;
    const goal = new Map<Joint | 'eyes', V>();
    let legs = false;
    if (body) {
      legs = this.body(world, image, goal, dt);
      this.hands(seen.hands ?? [], world, image, goal);
    } else {
      goal.set('eyes', [0, EYES, 0.065 * EYES]);
    }
    const head = face ? this.faceTurn(face) : this.headTurn(world!);

    // Steady when still, quick when it moves.
    for (const [joint, to] of goal) {
      const from = this.at.get(joint);
      const far = from ? size(sub(to, from)) : 0;
      const t = from ? clamp(dt * (6 + far * 90), 0, 1) : 1;
      this.at.set(joint, from ? add(from, sub(to, from), t) : to);
    }
    this.turn = this.towards(this.turn, head, clamp(dt * 14, 0, 1));

    const out = new Float32Array(CAMERA_BODY_FLOATS);
    out.set(this.at.get('eyes')!, 0);
    out.set(this.turn, 3);
    JOINTS.forEach((joint, i) => {
      const now = goal.has(joint) && (legs || !/knee|ankle|ball/.test(joint)) ? this.at.get(joint) : null;
      if (now) {
        out.set([...now, 1], 7 + i * 4);
      }
    });
    out.set(this.bends, CAMERA_BODY_FLOATS - FINGERS);
    return out.every((v) => Number.isFinite(v) && Math.abs(v) < 6) ? out : null;
  }

  /** Torso, arms and legs. True when the legs are really seen. */
  private body(world: Landmark[], image: Landmark[], goal: Map<Joint | 'eyes', V>, dt: number): boolean {
    const w = (i: number): V => point(world[i]);
    const middle = mid(w(11), w(12));
    const hipsSeen = within(image[23]) && within(image[24]);
    const legs = hipsSeen && [25, 26, 27, 28].every((i) => within(image[i]));
    let move: V;
    if (legs) {
      // The lower foot stands on the floor.
      move = [0, ANKLE - Math.min(w(27)[1], w(28)[1]), 0];
      goal.set('hips', add(mid(w(23), w(24)), move));
    } else {
      // Somebody at a desk: they stand (or sit) upright in the room, and lean the
      // way they lean. The hips the model makes up are not to be trusted.
      const lean = this.lean(image, w(11), w(12), dt);
      move = sub([lean[0], SHOULDERS - Math.abs(lean[0]) * 0.2, lean[1]], middle);
      goal.set('hips', [0, HIPS, 0]);
    }
    const put = (joint: Joint, i: number) => goal.set(joint, add(w(i), move));
    const half = legs ? sub(w(11), middle) : this.upright(sub(w(11), middle));
    const shoulder = { L: add(add(middle, move), half), R: add(add(middle, move), half, -1) };
    goal.set('shoulderL', shoulder.L);
    goal.set('shoulderR', shoulder.R);
    const neck = add(add(middle, move), [0, 0.08, 0]);
    goal.set('neck', neck);
    goal.set('chest', mid(neck, goal.get('hips')!));
    const eyes = sub(mid(w(2), w(5)), middle);
    goal.set('eyes', add(add(middle, move), [eyes[0], clamp(eyes[1], 0.05, 0.32), clamp(eyes[2], -0.1, 0.3)]));
    ([['L', 13, 15], ['R', 14, 16]] as const).forEach(([side, elbow, wrist]) => {
      const out = side === 'L' ? 1 : -1;
      const from = shoulder[side];
      // An arm out of the picture hangs down.
      goal.set(`elbow${side}`, within(image[elbow]) ? add(w(elbow), move) : add(from, [out * 0.05, -0.28, -0.02]));
      goal.set(`wrist${side}`, within(image[wrist]) ? add(w(wrist), move)
        : add(goal.get(`elbow${side}`)!, [0, -0.24, 0.06]));
    });
    if (legs) {
      ([['kneeL', 25], ['kneeR', 26], ['ankleL', 27], ['ankleR', 28], ['ballL', 31], ['ballR', 32]] as const)
        .forEach(([joint, i]) => put(joint, i));
    }
    return legs;
  }

  /** Half the shoulders' width, towards the left one, of somebody at a desk. With
   *  arms before the body the model loses the shoulders and turns them sideways,
   *  which nobody does who looks at a screen: at most 50 degrees round, 25 tilted. */
  private upright(half: V): V {
    const round = clamp(Math.atan2(-half[2], Math.max(half[0], 0.001)), -0.87, 0.87);
    const tilt = clamp(Math.atan2(half[1], Math.hypot(half[0], half[2])), -0.44, 0.44);
    const wide = clamp(size(half), 0.14, 0.21);
    return [wide * Math.cos(tilt) * Math.cos(round), wide * Math.sin(tilt), -wide * Math.cos(tilt) * Math.sin(round)];
  }

  /** How far the shoulders are from where they usually are: to the side, and ahead. */
  private lean(image: Landmark[], left: V, right: V, dt: number): [number, number] {
    const x = (image[11].x + image[12].x) / 2;
    const wide = Math.hypot(image[11].x - image[12].x, image[11].y - image[12].y);
    // Turned away the shoulders look narrow; that is not further off.
    const facing = clamp(Math.abs(left[0] - right[0]) / (size(sub(left, right)) || 1), 0.4, 1);
    const real = Math.max(wide / facing, 0.05);
    this.rest ??= { x, wide: real };
    const t = clamp(dt / SETTLE, 0, 1);
    this.rest.x += (x - this.rest.x) * t;
    this.rest.wide += (real - this.rest.wide) * t;
    const metre = 0.36 / real;
    const ahead = 0.9 * 0.36 * (1 / this.rest.wide - 1 / real);
    return [clamp((x - this.rest.x) * metre, -0.3, 0.3), clamp(ahead, -0.2, 0.3)];
  }

  /** Which way the palms point, and the fingers. */
  private hands(hands: { world: Landmark[]; image: Landmark[] }[], world: Landmark[], image: Landmark[],
    goal: Map<Joint | 'eyes', V>): void {
    ([['L', 15, 17, 19, 0], ['R', 16, 18, 20, 5]] as const).forEach(([side, wrist, little, index, first]) => {
      const at = goal.get(`wrist${side}`)!;
      const seen = within(image[wrist]);
      // By place, not by the model's word for it: it takes a left for a right.
      const near = (h: { image: Landmark[] }) => Math.hypot(h.image[0].x - image[wrist].x, h.image[0].y - image[wrist].y);
      const other = image[wrist === 15 ? 16 : 15];
      const hand = seen ? hands.filter((h) => h.world.length >= 21 && near(h) < 0.12
        && near(h) <= Math.hypot(h.image[0].x - other.x, h.image[0].y - other.y)).sort((a, b) => near(a) - near(b))[0] : undefined;
      let along: V;
      let toIndex: V;
      if (hand) {
        const from = point(hand.world[0]);
        along = sub(point(hand.world[9]), from);
        toIndex = sub(point(hand.world[5]), point(hand.world[17]));
        fingerBends(hand.world).forEach((bend, i) => {
          const was = this.bends[first + i];
          this.bends[first + i] = was < 0 ? bend : was + (bend - was) * 0.5;
        });
      } else {
        const p = (i: number): V => point(world[i]);
        along = seen ? sub(mid(p(index), p(little)), p(wrist)) : [0, -1, 0.1];
        toIndex = seen ? sub(p(index), p(little)) : [0, 0, 1];
        this.bends.fill(-1, first, first + 5);
      }
      const middle = add(at, unit(along), 0.09);
      const half = unit(toIndex);
      goal.set(`middle${side}`, middle);
      goal.set(`index${side}`, add(middle, half, 0.02));
      goal.set(`little${side}`, add(middle, half, -0.04));
    });
  }

  private faceTurn(m: ArrayLike<number>): Q {
    const column = (i: number): V => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];
    const x = unit(column(0));
    const y = unit(sub(column(1), [x[0] * dot(column(1), x), x[1] * dot(column(1), x), x[2] * dot(column(1), x)]));
    return rotation(x, y, cross(x, y));
  }

  /** From ears and nose, for a face the face model does not find. */
  private headTurn(world: Landmark[]): Q {
    const [nose, left, right] = [0, 7, 8].map((i) => point(world[i]));
    const x = unit(sub(left, right));
    let ahead = sub(nose, mid(left, right));
    ahead = sub(ahead, [x[0] * dot(ahead, x), x[1] * dot(ahead, x), x[2] * dot(ahead, x)]);
    const y = unit(cross(ahead, x));
    // A nose is lower than the ears when somebody looks straight ahead.
    const z = unit(add(unit(ahead), y, 0.25));
    return rotation(x, cross(z, x), z);
  }

  private towards(from: Q | null, to: Q, t: number): Q {
    if (!from) {
      return to;
    }
    const same = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + from[3] * to[3] < 0 ? -1 : 1;
    const q = from.map((v, i) => v + (to[i] * same - v) * t) as Q;
    const n = Math.hypot(...q) || 1;
    return q.map((v) => v / n) as Q;
  }
}
