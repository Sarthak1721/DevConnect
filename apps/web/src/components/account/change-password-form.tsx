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
import { Button } from '@/components/ui/button';
import { FormError, SavedStatus } from '@/components/ui/form-messages';
import { PageSection } from '@/components/ui/page-section';
import { PasswordField } from '@/components/ui/password-field';
import { changePassword } from '@/lib/auth';
import { showApiError } from '@/lib/form-errors';
import { keepFieldFocus } from '@/lib/keep-field-focus';
import { AccountEmail } from './account-email';
import { ACCOUNT_SECTIONS } from './sections';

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
    <PageSection
      section={ACCOUNT_SECTIONS.password}
      last={false}
      description="You’ll stay signed in here. Your other devices are signed out."
    >
      <form
        onSubmit={(event) => void handleSubmit(submit)(event)}
        onMouseDown={keepFieldFocus}
        noValidate
        className="flex flex-col items-stretch gap-4.5"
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
              At least {PASSWORD_MIN_LENGTH} characters ({length} so far). A few words are easier to
              remember.
            </>
          }
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />

        {errors.root?.server && <FormError>{errors.root.server.message}</FormError>}

        <Button
          type="submit"
          variant="primary"
          size="small"
          disabled={isSubmitting}
          className="self-start"
        >
          {isSubmitting ? 'Changing…' : 'Change password'}
        </Button>
        <SavedStatus ref={status}>
          {done && 'Password changed. Your other devices are signed out.'}
        </SavedStatus>
      </form>
    </PageSection>
  );
}
