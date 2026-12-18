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

const linksSchema = profileFieldsSchema.pick({ socialLinks: true });
type LinksInput = z.input<typeof linksSchema>;
type LinksOutput = z.output<typeof linksSchema>;
const FIELDS = [
  'socialLinks.github',
  'socialLinks.linkedin',
  'socialLinks.x',
  'socialLinks.website',
] as const;

function toValues(profile: PublicProfile): LinksInput {
  const links = profile.socialLinks;
  return {
    socialLinks: {
      github: links.github ?? '',
      linkedin: links.linkedin ?? '',
      x: links.x ?? '',
      website: links.website ?? '',
    },
  };
}

/** The four social links. Saving replaces all four: an emptied field removes that link. */
export function LinksSection({ userId, profile }: { userId: string; profile: PublicProfile }) {
  const save = useProfileSave(userId);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<LinksInput, unknown, LinksOutput>({
    resolver: zodResolver(linksSchema),
    mode: 'onTouched',
    defaultValues: toValues(profile),
  });
  const linkErrors = errors.socialLinks;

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
      id="links"
      title="Links"
      description="Full addresses starting with https://. Leave a field empty to remove that link."
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      savedMessage={saved}
      rootError={errors.root?.server?.message}
    >
      <TextField
        label="GitHub"
        type="url"
        inputMode="url"
        placeholder="https://github.com/your-name"
        error={linkErrors?.github?.message}
        {...register('socialLinks.github')}
      />
      <TextField
        label="LinkedIn"
        type="url"
        inputMode="url"
        placeholder="https://www.linkedin.com/in/your-name"
        error={linkErrors?.linkedin?.message}
        {...register('socialLinks.linkedin')}
      />
      <TextField
        label="X (Twitter)"
        type="url"
        inputMode="url"
        placeholder="https://x.com/your-name"
        error={linkErrors?.x?.message}
        {...register('socialLinks.x')}
      />
      <TextField
        label="Website"
        type="url"
        inputMode="url"
        placeholder="https://"
        error={linkErrors?.website?.message}
        {...register('socialLinks.website')}
      />
    </SectionForm>
  );
}
