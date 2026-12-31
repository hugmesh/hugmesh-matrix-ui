import { TestBed } from '@angular/core/testing';
import { MatrixService } from '../matrix.service';
import { RoomMediaAddService, VIDEO_STILL_FIELD } from './room-media-add.service';

const ROOM = '!r:t';

describe('RoomMediaAddService (posting media from the 3D room)', () => {
  let matrix: jasmine.SpyObj<MatrixService>;
  let adder: RoomMediaAddService;

  beforeEach(() => {
    matrix = jasmine.createSpyObj('MatrixService',
      ['cloakCapability', 'uploadMediaProtected', 'uploadMedia', 'sendImage', 'sendFile', 'sendMessage']);
    matrix.cloakCapability.and.resolveTo({ backend: 'none', available: false });
    matrix.uploadMediaProtected.and.resolveTo({ mxcUri: 'mxc://t/pic' } as never);
    matrix.uploadMedia.and.resolveTo({ mxcUri: 'mxc://t/file', contentUri: 'mxc://t/file' });
    matrix.sendImage.and.resolveTo('$image');
    matrix.sendFile.and.resolveTo('$file');
    matrix.sendMessage.and.resolveTo('$message');
    TestBed.configureTestingModule({ providers: [{ provide: MatrixService, useValue: matrix }] });
    adder = TestBed.inject(RoomMediaAddService);
  });

  it('sends a picture through the protected upload where the server can protect, and straight in elsewhere', async () => {
    const file = new File(['x'], 'cat.png', { type: 'image/png' });
    expect(await adder.addFile(ROOM, file)).toEqual({ eventId: '$image', kind: 'image', label: 'cat.png' });
    expect(matrix.uploadMediaProtected).not.toHaveBeenCalled();
    expect(matrix.uploadMedia).toHaveBeenCalledWith(file);
    matrix.cloakCapability.and.resolveTo({ backend: 'x', available: true } as never);
    await adder.addFile(ROOM, file);
    expect(matrix.uploadMediaProtected).toHaveBeenCalledWith(file, 'cloak', ROOM);
  });

  it('sends a video as a video, also when it has no still, and the rest as files', async () => {
    const added = await adder.addFile(ROOM, new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    expect(added.kind).toBe('video');
    expect(matrix.sendMessage).toHaveBeenCalledWith(ROOM, jasmine.objectContaining({ msgtype: 'm.video', url: 'mxc://t/file' }));
    expect((await adder.addFile(ROOM, new File(['x'], 'a.pdf', { type: 'application/pdf' }))).eventId).toBe('$file');
  });

  it('posts nothing when the server gave no address', async () => {
    matrix.uploadMedia.and.resolveTo({ mxcUri: '', contentUri: '' });
    await expectAsync(adder.addFile(ROOM, new File(['x'], 'a.pdf'))).toBeRejected();
    expect(matrix.sendFile).not.toHaveBeenCalled();
  });

  it('posts a YouTube video with its title and still, and without them when YouTube is silent', async () => {
    const asked = spyOn(window, 'fetch').and.callFake(async (url) => String(url).includes('oembed')
      ? new Response('{"title":"A film"}') : new Response(new Blob(['jpg'])));
    expect((await adder.addYoutube(ROOM, 'aqz-KE-bpKQ')).label).toBe('A film');
    expect(matrix.sendMessage).toHaveBeenCalledWith(ROOM, {
      msgtype: 'm.text', body: 'A film https://www.youtube.com/watch?v=aqz-KE-bpKQ', [VIDEO_STILL_FIELD]: 'mxc://t/file',
    } as never);
    asked.and.rejectWith(new TypeError('offline'));
    expect((await adder.addYoutube(ROOM, 'aqz-KE-bpKQ')).label).toBe('YouTube video');
    expect(matrix.sendMessage).toHaveBeenCalledWith(ROOM, { msgtype: 'm.text', body: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' });
  });
});
