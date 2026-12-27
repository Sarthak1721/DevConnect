'use client';

import { type LoginRequest, loginRequestSchema } from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form-messages';
import { PasswordField } from '@/components/ui/password-field';
import { TextField } from '@/components/ui/text-field';
import { useRedirectWhenSignedIn } from '@/hooks/use-redirect-when-signed-in';
import { login } from '@/lib/auth';
import { showApiError } from '@/lib/form-errors';
import { keepFieldFocus } from '@/lib/keep-field-focus';

/**
 * Validated in the browser with the same Zod schema the API uses (instant feedback), then by the
 * API again (the check that counts: anyone can skip the browser and call the API directly).
 */
export function LoginForm() {
  // Once signed in, this page has nothing to do: go where the user was heading.
  useRedirectWhenSignedIn();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    mode: 'onTouched', // validate a field when it loses focus, then as it's corrected
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (credentials) => {
    try {
      await login(credentials); // success updates the session; the hook above navigates
    } catch (error) {
      showApiError(error, setError, ['email', 'password']);
    }
  });

  return (
    <form
      onSubmit={onSubmit}
      onMouseDown={keepFieldFocus}
      noValidate
      className="flex flex-col items-stretch gap-5.5"
    >
      <TextField
        label="Email"
        type="email"
        // "username" tells password managers this is the account's sign-in name (ours is the
        // email), so they save and fill the email here rather than the public handle.
        autoComplete="username"
        error={errors.email?.message}
        {...register('email')}
      />
      <PasswordField
        label="Password"
        autoComplete="current-password"
        error={errors.password?.message}
        {...register('password')}
      />

      {errors.root?.server && <FormError>{errors.root.server.message}</FormError>}

      <Button type="submit" variant="primary" disabled={isSubmitting} className="self-start">
        {isSubmitting ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
