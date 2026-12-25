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
import { PasswordField } from '@/components/ui/password-field';
import { AFTER_ACCOUNT_DELETION_PATH } from '@/lib/account-deleted';
import { forgetDeletedAccount } from '@/lib/actions/forget-deleted-account';
import { deleteAccount } from '@/lib/auth';
import { showApiError } from '@/lib/form-errors';
import { AccountEmail } from './account-email';

export function DeleteAccount({ user }: { user: AuthUser }) {
  const [open, setOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);

  function cancel() {
    // The button must be back in the page before it can take the focus.
    flushSync(() => setOpen(false));
    openButton.current?.focus();
  }

  return (
    <section
      aria-labelledby="delete-account"
      className="space-y-5 rounded-lg border border-line bg-surface p-6"
    >
      <div className="space-y-2">
        <h2 id="delete-account" className="text-xl font-semibold">
          Delete account
        </h2>
        <p className="text-sm text-muted">
          This deletes your profile, posts, comments, likes, follows, pictures and GitHub link at
          once. Other people’s comments on your posts and their replies to your comments go too. It
          can’t be undone.
        </p>
      </div>

      {open ? (
        <ConfirmDeletion user={user} onCancel={cancel} />
      ) : (
        <button
          ref={openButton}
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-md border border-danger px-4 py-2 text-sm font-medium text-danger hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
        >
          Delete my account
        </button>
      )}
    </section>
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
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      <AccountEmail user={user} />
      <PasswordField
        label="Your password"
        autoComplete="current-password"
        autoFocus
        error={errors.password?.message}
        {...register('password')}
      />

      {errors.root?.server && (
        <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">
          {errors.root.server.message}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md border border-danger px-4 py-2 text-sm font-medium text-danger hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {busy ? 'Deleting…' : 'Delete permanently'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
