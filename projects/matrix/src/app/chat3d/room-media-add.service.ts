import { Injectable, inject } from '@angular/core';
import { MatrixService } from '../matrix.service';
import { PlacementKind } from './chat3d-scene.service';
import { videoStill } from './surface-picture';
import { youtubeDetails } from './youtube';

/** Where a message with a YouTube link carries the video's still, so that the
 *  others see it without their browsers asking YouTube. */
export const VIDEO_STILL_FIELD = 'net.hugmesh.video_still';

/** Something just posted to the chat, ready to go on a surface. */
export interface AddedMedia {
  eventId: string;
  kind: PlacementKind;
  label: string;
}

/** Posts media to a room's chat from its 3D room. */
@Injectable({ providedIn: 'root' })
export class RoomMediaAddService {
  private readonly matrix = inject(MatrixService);

  async addFile(roomId: string, file: File): Promise<AddedMedia> {
    const label = file.name;
    if (file.type.startsWith('image/')) {
      // As in the chat's own composer: protected from AI training by default,
      // wherever the server can do that.
      const cloak = (await this.matrix.cloakCapability()).available;
      const size = await createImageBitmap(file).catch(() => null);
      // Without the cloak the server's media proxy is off as well, so the picture goes straight in.
      const { mxcUri } = cloak ? await this.matrix.uploadMediaProtected(file, 'cloak', roomId)
        : await this.matrix.uploadMedia(file);
      const info = { w: size?.width, h: size?.height, mimetype: file.type, size: file.size };
      size?.close();
      return { eventId: await this.matrix.sendImage(roomId, uploaded(mxcUri), file, info), kind: 'image', label };
    }
    const { mxcUri } = await this.matrix.uploadMedia(file);
    if (!file.type.startsWith('video/')) {
      return { eventId: await this.matrix.sendFile(roomId, uploaded(mxcUri), file), kind: 'file', label };
    }
    const still = await videoStill(file);
    const poster = still && await this.uploadStill(still.still);
    const content = {
      msgtype: 'm.video', body: file.name, url: uploaded(mxcUri),
      info: {
        mimetype: file.type, size: file.size,
        ...(still && { w: still.w, h: still.h }),
        ...(poster && { thumbnail_url: poster }),
      },
    };
    return { eventId: await this.matrix.sendMessage(roomId, content), kind: 'video', label };
  }

  async addYoutube(roomId: string, id: string): Promise<AddedMedia> {
    const { title, still } = await youtubeDetails(id);
    const poster = still && await this.uploadStill(still);
    const link = `https://www.youtube.com/watch?v=${id}`;
    const content = {
      msgtype: 'm.text', body: title ? `${title} ${link}` : link,
      ...(poster && { [VIDEO_STILL_FIELD]: poster }),
    };
    return { eventId: await this.matrix.sendMessage(roomId, content), kind: 'youtube', label: title || 'YouTube video' };
  }

  /** A picture that only makes a surface nicer: going without it is fine. */
  private async uploadStill(still: Blob): Promise<string | null> {
    const file = new File([still], 'still.jpg', { type: 'image/jpeg' });
    return (await this.matrix.uploadMedia(file).catch(() => null))?.mxcUri || null;
  }
}

function uploaded(mxcUri: string): string {
  if (!mxcUri.startsWith('mxc://')) {
    throw new Error('the server gave no address for the file');
  }
  return mxcUri;
}
