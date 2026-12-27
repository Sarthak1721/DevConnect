'use client';

import {
  BIO_MAX_LENGTH,
  countCharacters,
  profileFieldsSchema,
  type PublicProfile,
} from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { TextAreaField } from '@/components/ui/text-area-field';
import { showApiError } from '@/lib/form-errors';
import { formatNumber } from '@/lib/format-number';
import { SectionForm } from './section-form';
import { savedMessage, useProfileSave } from './use-profile-save';

const aboutSchema = profileFieldsSchema.pick({ bio: true });
type AboutInput = z.input<typeof aboutSchema>;
type AboutOutput = z.output<typeof aboutSchema>;

function toValues(profile: PublicProfile): AboutInput {
  return { bio: profile.bio ?? '' };
}

/** The bio: plain text, line breaks kept. */
export function AboutSection({ userId, profile }: { userId: string; profile: PublicProfile }) {
  const save = useProfileSave(userId);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AboutInput, unknown, AboutOutput>({
    resolver: zodResolver(aboutSchema),
    mode: 'onTouched',
    defaultValues: toValues(profile),
  });
  // Counted like the API and the database count: code points, so an emoji is one character.
  const length = countCharacters(useWatch({ control, name: 'bio' }) ?? '');

  const onSubmit = handleSubmit(async (values) => {
    setSaved(null);
    try {
      const result = await save(values);
      reset(toValues(result.profile));
      setSaved(savedMessage(result.publicPageUpdated));
    } catch (error) {
      showApiError(error, setError, ['bio']);
    }
  });

  return (
    <SectionForm
      id="about"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      savedMessage={saved}
      rootError={errors.root?.server?.message}
    >
      <TextAreaField
        label="Bio"
        rows={6}
        hint={`${formatNumber(length)} of ${formatNumber(BIO_MAX_LENGTH)} characters. Plain text; line breaks are kept.`}
        error={errors.bio?.message}
        {...register('bio')}
      />
    </SectionForm>
  );
}
