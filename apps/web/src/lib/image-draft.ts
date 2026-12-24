import {
  imageAltSchema,
  type PostCreate,
  type PostImage,
  type PostUpdate,
} from '@devconnect/shared';

/**
 * The image of a post being written or edited, as a pure state machine (hooks/use-image-draft.ts
 * runs the uploads). The chosen file is kept until the post is saved, so a failed upload can be
 * repeated without choosing it again.
 */
export type ImageDraft =
  | { status: 'none' }
  /** Editing: the image the post already has. */
  | { status: 'existing'; image: PostImage; alt: string }
  | ({ status: 'uploading' } & Chosen)
  | ({ status: 'failed'; problem: string; canRetry: boolean } & Chosen)
  | ({ status: 'ready'; uploadId: string } & Chosen);

type Chosen = {
  file: Blob;
  /** A blob: address of the file, for the preview. */
  previewUrl: string;
  alt: string;
  /** Which upload this is: the answer to an earlier one, removed or repeated since, is ignored. */
  attempt: number;
};

/** The states in which a post can be sent. */
type SettledDraft = Extract<ImageDraft, { status: 'none' | 'existing' | 'ready' }>;

export type ImageDraftAction =
  | { type: 'reset'; image: PostImage | null }
  | { type: 'choose'; file: Blob; previewUrl: string; attempt: number }
  | { type: 'retry'; attempt: number }
  | { type: 'uploaded'; attempt: number; uploadId: string }
  | { type: 'failed'; attempt: number; problem: string; canRetry: boolean }
  /** The API answered that the upload is gone (it waits 24 hours). */
  | { type: 'gone'; problem: string }
  | { type: 'describe'; alt: string }
  | { type: 'remove' };

export function imageDraftOf(image: PostImage | null): ImageDraft {
  return image ? { status: 'existing', image, alt: image.alt ?? '' } : { status: 'none' };
}

export function reduceImageDraft(draft: ImageDraft, action: ImageDraftAction): ImageDraft {
  switch (action.type) {
    case 'reset':
      return imageDraftOf(action.image);
    case 'choose': {
      const { file, previewUrl, attempt } = action;
      return { status: 'uploading', file, previewUrl, attempt, alt: '' };
    }
    case 'retry': {
      if (draft.status !== 'failed') return draft;
      return { ...chosen(draft), status: 'uploading', attempt: action.attempt };
    }
    case 'uploaded':
      if (draft.status !== 'uploading' || draft.attempt !== action.attempt) return draft;
      return { ...draft, status: 'ready', uploadId: action.uploadId };
    case 'failed': {
      if (draft.status !== 'uploading' || draft.attempt !== action.attempt) return draft;
      const { problem, canRetry } = action;
      return { ...draft, status: 'failed', problem, canRetry };
    }
    case 'gone':
      if (draft.status !== 'ready') return draft;
      return { ...chosen(draft), status: 'failed', problem: action.problem, canRetry: true };
    case 'describe':
      // One line: a pasted line break becomes a space.
      return draft.status === 'none'
        ? draft
        : { ...draft, alt: action.alt.replace(/[\r\n\t]+/g, ' ') };
    case 'remove':
      return { status: 'none' };
  }
}

function chosen({ file, previewUrl, alt, attempt }: Chosen): Chosen {
  return { file, previewUrl, alt, attempt };
}

export const IMAGE_NOT_UPLOADED = "The image isn't uploaded. Try again, or remove it.";

/** The draft if a post can be sent with it, else what the author has to do first. */
export function checkImageDraft(
  draft: ImageDraft,
): { ok: true; draft: SettledDraft } | { ok: false; problem: string } {
  if (draft.status === 'uploading' || draft.status === 'failed') {
    return { ok: false, problem: IMAGE_NOT_UPLOADED };
  }
  if (draft.status !== 'none') {
    const issue = imageAltSchema.safeParse(draft.alt).error?.issues[0];
    if (issue) return { ok: false, problem: `Image description: ${issue.message}` };
  }
  return { ok: true, draft };
}

/** The `image` of a new post. */
export function newImage(draft: SettledDraft): PostCreate['image'] {
  if (draft.status !== 'ready') return undefined;
  return { uploadId: draft.uploadId, alt: draft.alt.trim() || null };
}

/**
 * The `image` of an edit: undefined leaves it alone, null removes it (see postUpdateSchema).
 * `original` is the image the post has now.
 */
export function imageChange(original: PostImage | null, draft: SettledDraft): PostUpdate['image'] {
  switch (draft.status) {
    case 'none':
      return original === null ? undefined : null;
    case 'existing': {
      const alt = draft.alt.trim() || null;
      return alt === draft.image.alt ? undefined : { alt };
    }
    case 'ready':
      return newImage(draft);
  }
}
