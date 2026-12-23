import { TestBed } from '@angular/core/testing';
import { MouthOverlayComponent, mouthShape } from './mouth-overlay.component';
import { FacedPicture } from '../util/face-map';

const PICTURE: FacedPicture = {
  aspect: 0.5,
  face: { mouth: [0.4, 0.3, 0.2, 0.01], eyes: [], line: '#112233', skin: null },
};

describe('mouthShape', () => {
  it('stays shut for silence and noise', () => {
    expect(mouthShape(PICTURE, 0)).toBeNull();
    expect(mouthShape(PICTURE, 0.05)).toBeNull();
    expect(mouthShape(PICTURE, NaN)).toBeNull();
  });

  it('opens downwards from the drawn lip, centred on it', () => {
    const half = mouthShape(PICTURE, 0.5)!.inside;
    const wide = mouthShape(PICTURE, 1)!.inside;
    expect(half.cx).toBeCloseTo(0.25);
    expect(wide.ry).toBeGreaterThan(half.ry);
    for (const { cy, ry } of [half, wide]) {
      expect(cy - ry).toBeCloseTo(0.3, 1); // the upper edge does not leave the lip
    }
    expect(wide.cy + wide.ry).toBeGreaterThan(half.cy + half.ry);
    expect(wide.rx * 2).toBeLessThan(0.1); // no wider than the mouth
  });
});

it('an open mouth is cut to the outline of the character', () => {
  const fixture = TestBed.createComponent(MouthOverlayComponent);
  fixture.componentRef.setInput('picture', PICTURE);
  fixture.componentRef.setInput('src', 'blob:https://chat.test/1');
  fixture.componentRef.setInput('openness', 1);
  fixture.detectChanges();
  const mouth = getComputedStyle(fixture.nativeElement.querySelector('.mouth-overlay'));
  expect(mouth.maskImage).toContain('blob:https://chat.test/1');
  expect(mouth.maskSize).toBe('contain');
});
