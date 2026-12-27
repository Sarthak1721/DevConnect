'use client';

import {
  EXPERIENCE_DESCRIPTION_MAX_LENGTH,
  experienceEntrySchema,
  MAX_EXPERIENCE_ENTRIES,
  type PublicProfile,
} from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { type Path, useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';
import { TextAreaField } from '@/components/ui/text-area-field';
import { buttonClass } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { showApiError } from '@/lib/form-errors';
import { SectionForm } from './section-form';
import { savedMessage, useProfileSave } from './use-profile-save';

/**
 * The form holds plain strings (what inputs give); an empty end month means "current role". The
 * transform turns that into the request's shape, then the shared schema validates it, so the
 * error paths (experience.2.endDate) are the API's, and API errors land on the same inputs.
 */
const experienceFormSchema = z.object({
  experience: z
    .array(
      z
        .object({
          title: z.string(),
          company: z.string(),
          startDate: z.string(),
          endDate: z.string(),
          description: z.string(),
        })
        .transform((entry): z.input<typeof experienceEntrySchema> => ({
          ...entry,
          startDate: entry.startDate.trim(),
          endDate: entry.endDate.trim() === '' ? null : entry.endDate.trim(),
        }))
        .pipe(experienceEntrySchema),
    )
    .max(MAX_EXPERIENCE_ENTRIES, { error: `Add at most ${MAX_EXPERIENCE_ENTRIES} positions.` }),
});
type ExperienceInput = z.input<typeof experienceFormSchema>;
type ExperienceOutput = z.output<typeof experienceFormSchema>;

const ENTRY_FIELD = /^experience\.\d+\.(title|company|startDate|endDate|description)$/;
const isEntryField = (path: string): path is Path<ExperienceInput> => ENTRY_FIELD.test(path);

const emptyEntry = { title: '', company: '', startDate: '', endDate: '', description: '' };

function toValues(profile: PublicProfile): ExperienceInput {
  return {
    experience: profile.experience.map((entry) => ({
      title: entry.title,
      company: entry.company,
      startDate: entry.startDate,
      endDate: entry.endDate ?? '',
      description: entry.description ?? '',
    })),
  };
}

/** Work experience. Stored (and shown after saving) current roles first, then newest first. */
export function ExperienceSection({ userId, profile }: { userId: string; profile: PublicProfile }) {
  const save = useProfileSave(userId);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ExperienceInput, unknown, ExperienceOutput>({
    resolver: zodResolver(experienceFormSchema),
    mode: 'onTouched',
    defaultValues: toValues(profile),
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'experience' });

  const onSubmit = handleSubmit(async (values) => {
    setSaved(null);
    try {
      const result = await save(values);
      reset(toValues(result.profile));
      setSaved(savedMessage(result.publicPageUpdated));
    } catch (error) {
      showApiError(error, setError, isEntryField);
    }
  });

  const listError = errors.experience?.message ?? errors.experience?.root?.message;

  return (
    <SectionForm
      id="experience"
      description="Months as YYYY-MM. Leave the end empty for your current role."
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      savedMessage={saved}
      rootError={errors.root?.server?.message}
    >
      {fields.length === 0 && <p className="text-muted">No positions yet.</p>}

      {fields.map((field, index) => {
        const entryErrors = errors.experience?.[index];
        return (
          <fieldset
            key={field.id}
            className="flex flex-col gap-4 rounded-2xl border-2 border-line p-4 pt-2 sm:px-5"
          >
            <legend className="px-1.5 font-semibold">Position {index + 1}</legend>
            <TextField
              label="Title"
              error={entryErrors?.title?.message}
              {...register(`experience.${index}.title`)}
            />
            <TextField
              label="Company"
              error={entryErrors?.company?.message}
              {...register(`experience.${index}.company`)}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Start month"
                type="month"
                placeholder="YYYY-MM"
                error={entryErrors?.startDate?.message}
                {...register(`experience.${index}.startDate`)}
              />
              <TextField
                label="End month"
                type="month"
                placeholder="YYYY-MM"
                hint="Empty: current role."
                error={entryErrors?.endDate?.message}
                {...register(`experience.${index}.endDate`)}
              />
            </div>
            <TextAreaField
              label="Description (optional)"
              rows={3}
              hint={`At most ${EXPERIENCE_DESCRIPTION_MAX_LENGTH} characters.`}
              error={entryErrors?.description?.message}
              {...register(`experience.${index}.description`)}
            />
            <button
              type="button"
              onClick={() => remove(index)}
              className={`${buttonClass({ size: 'small' })} self-start`}
            >
              Remove position {index + 1}
            </button>
          </fieldset>
        );
      })}

      {listError && <p className="text-small font-medium text-danger">{listError}</p>}

      <button
        type="button"
        onClick={() => append(emptyEntry)}
        disabled={fields.length >= MAX_EXPERIENCE_ENTRIES}
        className={`${buttonClass({ size: 'small' })} self-start`}
      >
        Add a position
      </button>
    </SectionForm>
  );
}
