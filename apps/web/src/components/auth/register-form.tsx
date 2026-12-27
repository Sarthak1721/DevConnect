'use client';

import {
  countCharacters,
  PASSWORD_MIN_LENGTH,
  type RegisterRequest,
  registerRequestSchema,
} from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form-messages';
import { PasswordField } from '@/components/ui/password-field';
import { TextField } from '@/components/ui/text-field';
import { useRedirectWhenSignedIn } from '@/hooks/use-redirect-when-signed-in';
import { register as registerAccount } from '@/lib/auth';
import { showApiError } from '@/lib/form-errors';
import { keepFieldFocus } from '@/lib/keep-field-focus';

export function RegisterForm() {
  useRedirectWhenSignedIn();

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterRequest>({
    resolver: zodResolver(registerRequestSchema),
    mode: 'onTouched',
    defaultValues: { name: '', username: '', email: '', password: '' },
  });

  // Live previews: the profile address and the password length, as the user types.
  const [username, password] = useWatch({ control, name: ['username', 'password'] });
  const handle = username.trim().toLowerCase() || 'your-username';
  const passwordLength = countCharacters(password.normalize('NFKC'));

  const onSubmit = handleSubmit(async (account) => {
    try {
      await registerAccount(account);
    } catch (error) {
      showApiError(error, setError, ['name', 'username', 'email', 'password']);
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
        label="Name"
        autoComplete="name"
        error={errors.name?.message}
        {...register('name')}
      />
      <TextField
        label="Username"
        // The public handle (/u/<username>), not what you sign in with: "nickname" keeps password
        // managers from saving it as the login name.
        autoComplete="nickname"
        autoCapitalize="none"
        spellCheck={false}
        hint={
          <>
            Your profile: <span className="font-mono text-ink">/u/{handle}</span>
          </>
        }
        error={errors.username?.message}
        {...register('username')}
      />
      <TextField
        label="Email"
        type="email"
        // The sign-in name: password managers save this one together with the new password.
        autoComplete="username"
        hint="Only you see it."
        error={errors.email?.message}
        {...register('email')}
      />
      <PasswordField
        label="Password"
        autoComplete="new-password"
        hint={
          <>
            At least {PASSWORD_MIN_LENGTH} characters ({passwordLength} so far). A few words are
            easier to remember.
          </>
        }
        error={errors.password?.message}
        {...register('password')}
      />

      {errors.root?.server && <FormError>{errors.root.server.message}</FormError>}

      <Button type="submit" variant="primary" disabled={isSubmitting} className="self-start">
        {isSubmitting ? 'Creating your account…' : 'Create account'}
      </Button>
    </form>
  );
}
