'use client';

import {
  type AuthUser,
  type DeleteAccountRequest,
  deleteAccountRequestSchema,
} from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form-messages';
import { PageSection } from '@/components/ui/page-section';
import { PasswordField } from '@/components/ui/password-field';
import { AFTER_ACCOUNT_DELETION_PATH } from '@/lib/account-deleted';
import { forgetDeletedAccount } from '@/lib/actions/forget-deleted-account';
import { deleteAccount } from '@/lib/auth';
import { showApiError } from '@/lib/form-errors';
import { AccountEmail } from './account-email';
import { ACCOUNT_SECTIONS } from './sections';

export function DeleteAccount({ user }: { user: AuthUser }) {
  const [open, setOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);

  function cancel() {
    // The button must be back in the page before it can take the focus.
    flushSync(() => setOpen(false));
    openButton.current?.focus();
  }

  return (
    <PageSection
      section={ACCOUNT_SECTIONS.deletion}
      last
      description="This deletes your profile, posts, comments, likes, follows, pictures and GitHub link at once. Other people’s comments on your posts and their replies to your comments go too. It can’t be undone."
    >
      {open ? (
        <ConfirmDeletion user={user} onCancel={cancel} />
      ) : (
        <Button
          ref={openButton}
          variant="danger"
          size="small"
          onClick={() => setOpen(true)}
          className="self-start"
        >
          Delete my account
        </Button>
      )}
    </PageSection>
  );
}

function ConfirmDeletion({ user, onCancel }: { user: AuthUser; onCancel: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DeleteAccountRequest>({
    resolver: zodResolver(deleteAccountRequestSchema),
    defaultValues: { password: '' },
  });
  const busy = isSubmitting || leaving;

  const onSubmit = handleSubmit(async ({ password }) => {
    try {
      await deleteAccount(password);
    } catch (error) {
      showApiError(error, setError, ['password']);
      return;
    }
    setLeaving(true); // the account is gone, whatever happens now
    try {
      await forgetDeletedAccount(user.username);
    } catch {
      // The cached public pages catch up on their own.
    }
    // A full page load: nothing of the account stays in this tab's memory. replace: Back mustn't lead
    // to the settings of an account that no longer exists.
    window.location.replace(AFTER_ACCOUNT_DELETION_PATH);
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col items-stretch gap-4.5">
      <AccountEmail user={user} />
      <PasswordField
        label="Your password"
        autoComplete="current-password"
        autoFocus
        error={errors.password?.message}
        {...register('password')}
      />

      {errors.root?.server && <FormError>{errors.root.server.message}</FormError>}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" size="small" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete permanently'}
        </Button>
        <Button size="small" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
