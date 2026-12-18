import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiRequestError } from './api-client';

/**
 * Puts an API error where the user will see it: next to the field it is about when the API names
 * one (validation errors, EMAIL_TAKEN, USERNAME_TAKEN all carry [{ path, message }] details),
 * otherwise at the top of the form.
 *
 * API paths are dotted ("experience.3.endDate"), which is also how react-hook-form names fields
 * inside arrays, so a nested problem lands on the right input.
 */

export type FieldDetail<TPath extends string = string> = { path: TPath; message: string };

/**
 * The details of an API error that belong to a field of this form, in the API's order. `isField`
 * says whether a path is one of the form's fields: a fixed list for simple forms, a pattern for
 * forms with lists (experience.0.title, experience.1.title, ...).
 */
export function matchApiDetails<TPath extends string>(
  details: unknown,
  isField: (path: string) => path is TPath,
): FieldDetail<TPath>[] {
  if (!Array.isArray(details)) return [];
  return details.filter(
    (detail: unknown): detail is FieldDetail<TPath> =>
      typeof detail === 'object' &&
      detail !== null &&
      'path' in detail &&
      typeof detail.path === 'string' &&
      'message' in detail &&
      typeof detail.message === 'string' &&
      isField(detail.path),
  );
}

export function showApiError<TFields extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<TFields>,
  fields: readonly Path<TFields>[] | ((path: string) => path is Path<TFields>),
): void {
  if (!(error instanceof ApiRequestError)) {
    setError('root.server', { message: 'Something went wrong. Please try again.' });
    return;
  }

  const isField =
    typeof fields === 'function'
      ? fields
      : (path: string): path is Path<TFields> => fields.some((field) => field === path);

  const matched = matchApiDetails(error.details, isField);
  matched.forEach((detail, index) => {
    // Focus the first field with a problem, so keyboard and screen-reader users land on it.
    setError(detail.path, { message: detail.message }, { shouldFocus: index === 0 });
  });
  if (matched.length === 0) setError('root.server', { message: messageOf(error) });
}

function messageOf(error: ApiRequestError): string {
  if (error.code === 'RATE_LIMITED' && error.retryAfterSeconds !== undefined) {
    const minutes = Math.ceil(error.retryAfterSeconds / 60);
    return `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return error.message;
}
