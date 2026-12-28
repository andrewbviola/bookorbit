import { Readable } from 'stream';
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import { makeUser } from '../../common/test-utils/make-user';
import { EmailSendOrchestrator } from './email-send-orchestrator.service';
import { KINDLE_CONVERT_SUBJECT } from './email-send.constants';

vi.mock('../book/delivery-stream', () => ({ openDeliveryStream: vi.fn(() => Promise.resolve(Readable.from([]))) }));

const user = makeUser({ id: 7, permissions: [Permission.EmailSend, Permission.MangaAccess] });
const unbuilt = {
  id: 100,
  bookId: 1,
  absolutePath: '/data/manga/7/1/manga-1.cbz',
  format: 'cbz',
  role: 'content',
  mediaOverlayAvailable: false,
  mangaOwnerId: 7 as number | null,
  mtime: null as Date | null,
  sizeBytes: null as number | null,
  ino: 0n,
};
const built = { ...unbuilt, mtime: new Date('2026-12-01T00:00:00.000Z'), sizeBytes: 900, ino: 44n };
const ordinary = { ...built, id: 200, absolutePath: '/books/dune.cbz', mangaOwnerId: null };

function setup(file: typeof unbuilt = unbuilt, rebuilt: typeof unbuilt = built, deviceType: string | null = null) {
  const recipient = { id: 10, email: 'reader@example.com', name: 'Reader', deviceType, preferredFormat: null, defaultTemplateId: null };
  const sendMail = vi.fn().mockResolvedValue({});
  const mocks = {
    books: {
      resolveSelectionToIds: vi.fn().mockResolvedValue([1]),
      verifyFileAccess: vi.fn().mockResolvedValue(rebuilt),
    },
    access: {
      assertUserCanAccessBook: vi.fn().mockResolvedValue(undefined),
      assertUserCanAccessBooks: vi.fn().mockResolvedValue(undefined),
    },
    selector: { select: vi.fn().mockResolvedValue(rebuilt).mockResolvedValueOnce(file) },
    log: {
      create: vi.fn().mockResolvedValue({ id: 400 }),
      updateDelivery: vi.fn().mockResolvedValue([]),
      markSent: vi.fn().mockResolvedValue({}),
      markFailed: vi.fn().mockResolvedValue({ isFinal: true }),
      getForResend: vi.fn(),
    },
    artifacts: {
      prepare: vi.fn((source: typeof unbuilt) =>
        Promise.resolve({
          artifactId: 'revision',
          sourceRevision: 'revision',
          requestedVariant: null,
          actualVariant: 'original',
          format: 'cbz',
          sizeBytes: 900,
          sha256: 'revision',
          fileHash: 'hash',
          outcome: 'original',
          path: source.absolutePath,
          release: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    },
    users: { findByIdWithPermissions: vi.fn().mockResolvedValue(user) },
    mangaArchive: { ensureForAccount: vi.fn().mockResolvedValue(undefined) },
    sendMail,
  };
  const orchestrator = new EmailSendOrchestrator(
    mocks.books as never,
    mocks.access as never,
    { resolve: vi.fn().mockResolvedValue({ providerId: 300, config: {} }) } as never,
    mocks.selector as never,
    { getOwnedById: vi.fn().mockResolvedValue(recipient), getOwnedByIds: vi.fn().mockResolvedValue([recipient]) } as never,
    {} as never,
    { resolveTemplate: vi.fn().mockResolvedValue({ id: 5, subject: 'Your copy of {{title}}', bodyText: 'Body' }) } as never,
    { buildForBook: vi.fn().mockResolvedValue({ title: 'Secret Series' }) } as never,
    { getForUser: vi.fn().mockResolvedValue(null) } as never,
    mocks.log as never,
    { buildTransporter: vi.fn().mockReturnValue({ sendMail }) } as never,
    { notify: vi.fn().mockResolvedValue(undefined) } as never,
    undefined,
    mocks.artifacts as never,
    mocks.users as never,
    mocks.mangaArchive as never,
  );
  return { orchestrator, ...mocks };
}

describe('EmailSendOrchestrator private manga', () => {
  const dto = { bookIds: [1], recipientIds: [10] };

  it('accepts the send before the CBZ exists, then attaches the file record written by the build', async () => {
    const { orchestrator, mangaArchive, artifacts, selector, log, sendMail } = setup();
    let finishBuild!: () => void;
    mangaArchive.ensureForAccount.mockReturnValue(new Promise<void>((resolve) => (finishBuild = resolve)));

    await expect(orchestrator.send(dto, user)).resolves.toEqual({ queued: 1 });
    await vi.waitFor(() => expect(mangaArchive.ensureForAccount).toHaveBeenCalledWith(100, 7));
    expect(artifacts.prepare).not.toHaveBeenCalled();

    finishBuild();
    await vi.waitFor(() => expect(log.markSent).toHaveBeenCalledWith(400));

    expect(selector.select).toHaveBeenLastCalledWith(1, 100, null);
    expect(artifacts.prepare).toHaveBeenCalledTimes(1);
    expect(artifacts.prepare).toHaveBeenCalledWith(built, null, undefined);
    expect(log.updateDelivery).toHaveBeenCalledWith(400, expect.objectContaining({ dispatchPhase: 'prepared', sourceRevision: 'revision' }));
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('keeps the title out of the log administrators can read, but not out of the message', async () => {
    const { orchestrator, log, sendMail } = setup();

    await orchestrator.send(dto, user);
    await vi.waitFor(() => expect(log.markSent).toHaveBeenCalled());

    expect(log.create).toHaveBeenCalledWith(expect.objectContaining({ bookId: 1, subject: null }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Your copy of Secret Series' }));
  });

  it('keeps the Kindle subject, which a resend reads to recognise the device', async () => {
    const { orchestrator, log } = setup(unbuilt, built, 'kindle');

    await orchestrator.send(dto, user);
    await vi.waitFor(() => expect(log.markSent).toHaveBeenCalled());

    expect(log.create).toHaveBeenCalledWith(expect.objectContaining({ subject: KINDLE_CONVERT_SUBJECT }));
  });

  it('sends nothing when the CBZ cannot be built', async () => {
    const { orchestrator, mangaArchive, artifacts, log, sendMail } = setup();
    mangaArchive.ensureForAccount.mockRejectedValue(new ServiceUnavailableException('The source is unavailable'));

    await orchestrator.send(dto, user);
    await vi.waitFor(() => expect(log.markFailed).toHaveBeenCalledWith(400, 'The source is unavailable', 2));

    expect(artifacts.prepare).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends nothing when access is revoked while the CBZ is built', async () => {
    const { orchestrator, mangaArchive, users, log, sendMail } = setup();
    mangaArchive.ensureForAccount.mockImplementation(() => {
      users.findByIdWithPermissions.mockResolvedValue({ ...user, permissions: [] });
      return Promise.resolve();
    });

    await orchestrator.send(dto, user);
    await vi.waitFor(() => expect(log.markFailed).toHaveBeenCalledWith(400, expect.any(String), 2));

    expect(sendMail).not.toHaveBeenCalled();
  });

  it('records and builds nothing when the request may not read the manga', async () => {
    const { orchestrator, access, mangaArchive, log } = setup();
    access.assertUserCanAccessBooks.mockRejectedValue(new ForbiddenException('Manga access is required'));

    await expect(orchestrator.send(dto, user)).rejects.toBeInstanceOf(ForbiddenException);

    expect(log.create).not.toHaveBeenCalled();
    expect(mangaArchive.ensureForAccount).not.toHaveBeenCalled();
  });

  it('builds a missing CBZ again for a resend', async () => {
    const { orchestrator, mangaArchive, artifacts, log } = setup();
    log.getForResend.mockResolvedValue({ bookId: 1, bookFileId: 100, toEmail: 'reader@example.com', subject: null, sourceRevision: null });

    await expect(orchestrator.resend(300, user)).resolves.toEqual({ queued: 1 });
    await vi.waitFor(() => expect(log.markSent).toHaveBeenCalledWith(400));

    expect(mangaArchive.ensureForAccount).toHaveBeenCalledWith(100, 7);
    expect(artifacts.prepare).toHaveBeenCalledWith(built, null, undefined);
    expect(log.create).toHaveBeenCalledWith(expect.objectContaining({ subject: null }));
  });

  it('leaves an ordinary book on the existing path', async () => {
    const { orchestrator, mangaArchive, artifacts, selector, log } = setup(ordinary, ordinary);

    await orchestrator.send(dto, user);
    await vi.waitFor(() => expect(log.markSent).toHaveBeenCalled());

    expect(mangaArchive.ensureForAccount).not.toHaveBeenCalled();
    expect(selector.select).toHaveBeenCalledTimes(1);
    expect(artifacts.prepare).toHaveBeenNthCalledWith(1, ordinary, 'original');
    expect(log.create).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Your copy of Secret Series' }));
  });
});
