import type { PostImage } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import {
  checkImageDraft,
  IMAGE_NOT_UPLOADED,
  imageChange,
  type ImageDraft,
  type ImageDraftAction,
  imageDraftOf,
  newImage,
  reduceImageDraft,
} from './image-draft';

const file = new Blob(['x']);
const choose = { type: 'choose', file, previewUrl: 'blob:1', attempt: 1 } as const;
const uploaded = { type: 'uploaded', attempt: 1, uploadId: 'u1' } as const;
const failed = { type: 'failed', attempt: 1, problem: 'Offline.', canRetry: true } as const;
const describeAs = (alt: string) => ({ type: 'describe', alt }) as const;

const image: PostImage = { url: 'https://x/a.jpg', width: 16, height: 9, alt: 'A terminal' };

const run = (actions: ImageDraftAction[], start: ImageDraft = { status: 'none' }) =>
  actions.reduce(reduceImageDraft, start);

function settled(actions: ImageDraftAction[], start?: ImageDraft) {
  const checked = checkImageDraft(run(actions, start));
  if (!checked.ok) throw new Error(checked.problem);
  return checked.draft;
}

describe('reduceImageDraft', () => {
  it('goes from choosing to ready, keeping a description written meanwhile', () => {
    expect(run([choose, describeAs('A terminal'), uploaded])).toEqual({
      status: 'ready',
      file,
      previewUrl: 'blob:1',
      attempt: 1,
      alt: 'A terminal',
      uploadId: 'u1',
    });
  });

  it('keeps the file and the description when the upload fails, for another try', () => {
    const draft = run([choose, describeAs('A terminal'), failed]);
    expect(draft).toMatchObject({ status: 'failed', problem: 'Offline.', file, alt: 'A terminal' });
    expect(
      run(
        [
          { type: 'retry', attempt: 2 },
          { ...uploaded, attempt: 2 },
        ],
        draft,
      ),
    ).toMatchObject({
      status: 'ready',
      uploadId: 'u1',
      alt: 'A terminal',
    });
  });

  it('ignores the answer to an upload that was removed, replaced or repeated', () => {
    expect(run([choose, { type: 'remove' }, uploaded])).toEqual({ status: 'none' });
    const second = { ...choose, previewUrl: 'blob:2', attempt: 2 };
    for (const late of [uploaded, failed]) {
      expect(run([choose, { type: 'remove' }, second, late])).toMatchObject({
        status: 'uploading',
        previewUrl: 'blob:2',
      });
      expect(run([choose, failed, { type: 'retry', attempt: 2 }, late]).status).toBe('uploading');
    }
  });

  it('turns an upload that is gone into a failed one that can be repeated', () => {
    const draft = run([choose, describeAs('Kept'), uploaded, { type: 'gone', problem: 'Gone.' }]);
    expect(draft).toMatchObject({ status: 'failed', canRetry: true, alt: 'Kept', file });
    expect(draft).not.toHaveProperty('uploadId');
  });

  it('keeps a description on one line', () => {
    expect(run([choose, describeAs('a\r\nb\tc')])).toMatchObject({ alt: 'a b c' });
  });
});

describe('checkImageDraft', () => {
  const problemOf = (draft: ImageDraft) => {
    const checked = checkImageDraft(draft);
    return checked.ok ? undefined : checked.problem;
  };

  it('accepts no image, the existing one and a finished upload, with or without a description', () => {
    expect(problemOf(run([]))).toBeUndefined();
    expect(problemOf(imageDraftOf(image))).toBeUndefined();
    expect(problemOf(run([choose, uploaded]))).toBeUndefined();
  });

  it('refuses an image that is not uploaded, and a description the API would refuse', () => {
    expect(problemOf(run([choose]))).toBe(IMAGE_NOT_UPLOADED);
    expect(problemOf(run([choose, failed]))).toBe(IMAGE_NOT_UPLOADED);
    expect(problemOf(run([choose, uploaded, describeAs('x'.repeat(501))]))).toBe(
      'Image description: Use at most 500 characters.',
    );
  });
});

describe('newImage', () => {
  it('is the upload with its description, or nothing', () => {
    expect(newImage(settled([]))).toBeUndefined();
    expect(newImage(settled([choose, uploaded]))).toEqual({ uploadId: 'u1', alt: null });
    expect(newImage(settled([choose, describeAs('  A cat '), uploaded]))).toEqual({
      uploadId: 'u1',
      alt: 'A cat',
    });
  });
});

describe('imageChange', () => {
  it('says only what changed', () => {
    const start = imageDraftOf(image);
    expect(imageChange(image, settled([], start))).toBeUndefined();
    expect(imageChange(image, settled([describeAs(' A terminal ')], start))).toBeUndefined();
    expect(imageChange(image, settled([describeAs('Green')], start))).toEqual({ alt: 'Green' });
    expect(imageChange(image, settled([describeAs(' ')], start))).toEqual({ alt: null });
    expect(imageChange(image, settled([{ type: 'remove' }], start))).toBeNull();
    const replaced = settled([{ type: 'remove' }, choose, uploaded], start);
    expect(imageChange(image, replaced)).toEqual({ uploadId: 'u1', alt: null });
  });
});
