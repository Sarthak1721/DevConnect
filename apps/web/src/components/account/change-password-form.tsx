'use client';

import {
  type AuthUser,
  type ChangePasswordRequest,
  changePasswordRequestSchema,
  countCharacters,
  PASSWORD_MIN_LENGTH,
} from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { PasswordField } from '@/components/ui/password-field';
import { changePassword } from '@/lib/auth';
import { showApiError } from '@/lib/form-errors';
import { keepFieldFocus } from '@/lib/keep-field-focus';
import { AccountEmail } from './account-email';

export function ChangePasswordForm({ user }: { user: AuthUser }) {
  const [done, setDone] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordRequest>({
    resolver: zodResolver(changePasswordRequestSchema),
    mode: 'onTouched',
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const newPassword = useWatch({ control, name: 'newPassword' });
  const length = countCharacters(newPassword.normalize('NFKC'));

  async function submit(change: ChangePasswordRequest) {
    setDone(false);
    try {
      await changePassword(change);
      setDone(true);
      // First the focus, then the empty fields: leaving an empty field would show "Enter your current
      // password." next to the good news.
      status.current?.focus();
      reset();
    } catch (error) {
      showApiError(error, setError, ['currentPassword', 'newPassword']);
    }
  }

  return (
    <section
      aria-labelledby="change-password"
      className="space-y-5 rounded-lg border border-line bg-surface p-6"
    >
      <div className="space-y-2">
        <h2 id="change-password" className="text-xl font-semibold">
          Change password
        </h2>
        <p className="text-sm text-muted">
          You’ll stay signed in here. Your other devices are signed out.
        </p>
      </div>

      <form
        onSubmit={(event) => void handleSubmit(submit)(event)}
        onMouseDown={keepFieldFocus}
        noValidate
        className="space-y-5"
      >
        <AccountEmail user={user} />
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          hint={
            <>
              At least {PASSWORD_MIN_LENGTH} characters ({length} so far). A few unrelated words,
              like a short sentence, are long and easy to remember. Symbols are optional.
            </>
          }
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />

        {errors.root?.server && (
          <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">
            {errors.root.server.message}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-md bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {isSubmitting ? 'Changing…' : 'Change password'}
        </button>
        {/* Always in the page: screen readers announce a change to it, not a new element. */}
        <p
          ref={status}
          role="status"
          tabIndex={-1}
          className="text-sm font-medium text-success outline-none"
        >
          {done && 'Password changed. Your other devices are signed out.'}
        </p>
      </form>
    </section>
  );
}
