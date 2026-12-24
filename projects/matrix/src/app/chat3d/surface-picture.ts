/** Width : height of each kind of surface, as `room.tscn` builds them. */
function aspectOf(surfaceId: string): number {
  return surfaceId.startsWith('table') ? 0.9 / 0.6 : surfaceId === 'stage' ? 2.6 / 1.5 : 3.2 / 1.8;
}

const HEIGHT = 900;

/**
 * A picture as a surface shows it: whole, upright and undistorted, with dark
 * bars where its shape differs. The game stretches what it gets over the
 * surface, ignores a phone photo's rotation, and reads only PNG, JPEG and WebP
 * up to 4 MiB. Null when this browser cannot read the picture either.
 */
export async function surfacePicture(bytes: ArrayBuffer, surfaceId: string): Promise<ArrayBuffer | null> {
  let picture: ImageBitmap | null = null;
  try {
    picture = await createImageBitmap(new Blob([bytes]));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(HEIGHT * aspectOf(surfaceId));
    canvas.height = HEIGHT;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#0b0e12';
    c.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / picture.width, canvas.height / picture.height);
    const [w, h] = [picture.width * scale, picture.height * scale];
    c.drawImage(picture, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
    return blob ? await blob.arrayBuffer() : null;
  } catch {
    return null;
  } finally {
    picture?.close();
  }
}

/** A still from early in a video, or null when this browser cannot play it. */
export async function videoStill(file: Blob): Promise<{ still: Blob; w: number; h: number } | null> {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const late = setTimeout(() => reject(new Error('timeout')), 8_000);
      video.onerror = () => { clearTimeout(late); reject(new Error('unplayable')); };
      video.onseeked = () => { clearTimeout(late); resolve(); };
      // The very first frame is often black.
      video.onloadeddata = () => { video.currentTime = Math.min(1, (video.duration || 0) / 4); };
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = url;
    });
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const still = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    return still && { still, w: video.videoWidth, h: video.videoHeight };
  } catch {
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
