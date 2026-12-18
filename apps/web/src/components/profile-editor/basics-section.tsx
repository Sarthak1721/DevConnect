'use client';

import { profileFieldsSchema, type PublicProfile } from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { TextField } from '@/components/ui/text-field';
import { showApiError } from '@/lib/form-errors';
import { SectionForm } from './section-form';
import { savedMessage, useProfileSave } from './use-profile-save';

const basicsSchema = profileFieldsSchema.pick({
  name: true,
  headline: true,
  location: true,
  portfolioUrl: true,
});
type BasicsInput = z.input<typeof basicsSchema>;
type BasicsOutput = z.output<typeof basicsSchema>;
const FIELDS = ['name', 'headline', 'location', 'portfolioUrl'] as const;

function toValues(profile: PublicProfile): BasicsInput {
  return {
    name: profile.name,
    headline: profile.headline ?? '',
    location: profile.location ?? '',
    portfolioUrl: profile.portfolioUrl ?? '',
  };
}

/** Name, headline, location and portfolio link. */
export function BasicsSection({ userId, profile }: { userId: string; profile: PublicProfile }) {
  const save = useProfileSave(userId);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<BasicsInput, unknown, BasicsOutput>({
    resolver: zodResolver(basicsSchema),
    mode: 'onTouched',
    defaultValues: toValues(profile),
  });

  const onSubmit = handleSubmit(async (values) => {
    setSaved(null);
    try {
      const result = await save(values);
      reset(toValues(result.profile));
      setSaved(savedMessage(result.publicPageUpdated));
    } catch (error) {
      showApiError(error, setError, FIELDS);
    }
  });

  return (
    <SectionForm
      id="basics"
      title="Basics"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      savedMessage={saved}
      rootError={errors.root?.server?.message}
    >
      <TextField
        label="Name"
        autoComplete="name"
        error={errors.name?.message}
        {...register('name')}
      />
      <TextField
        label="Headline"
        hint="One line about what you do, e.g. “Backend engineer · Postgres and Node.js”."
        error={errors.headline?.message}
        {...register('headline')}
      />
      <TextField
        label="Location"
        autoComplete="address-level2"
        error={errors.location?.message}
        {...register('location')}
      />
      <TextField
        label="Portfolio"
        type="url"
        inputMode="url"
        placeholder="https://"
        error={errors.portfolioUrl?.message}
        {...register('portfolioUrl')}
      />
    </SectionForm>
  );
}
