'use client';

import {
  educationEntrySchema,
  MAX_EDUCATION_ENTRIES,
  type PublicProfile,
} from '@devconnect/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { type Path, useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';
import { buttonClass } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { showApiError } from '@/lib/form-errors';
import { SectionForm } from './section-form';
import { savedMessage, useProfileSave } from './use-profile-save';

/** "2024" → 2024; anything that isn't digits → NaN, which the schema refuses with "Enter a year." */
function toYear(text: string): number {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** Plain strings in the form; years become numbers, an empty end year becomes null. */
const educationFormSchema = z.object({
  education: z
    .array(
      z
        .object({
          school: z.string(),
          degree: z.string(),
          startYear: z.string(),
          endYear: z.string(),
        })
        .transform((entry): z.input<typeof educationEntrySchema> => ({
          ...entry,
          startYear: toYear(entry.startYear),
          endYear: entry.endYear.trim() === '' ? null : toYear(entry.endYear),
        }))
        .pipe(educationEntrySchema),
    )
    .max(MAX_EDUCATION_ENTRIES, { error: `Add at most ${MAX_EDUCATION_ENTRIES} entries.` }),
});
type EducationInput = z.input<typeof educationFormSchema>;
type EducationOutput = z.output<typeof educationFormSchema>;

const ENTRY_FIELD = /^education\.\d+\.(school|degree|startYear|endYear)$/;
const isEntryField = (path: string): path is Path<EducationInput> => ENTRY_FIELD.test(path);

const emptyEntry = { school: '', degree: '', startYear: '', endYear: '' };

function toValues(profile: PublicProfile): EducationInput {
  return {
    education: profile.education.map((entry) => ({
      school: entry.school,
      degree: entry.degree,
      startYear: String(entry.startYear),
      endYear: entry.endYear === null ? '' : String(entry.endYear),
    })),
  };
}

/** Education. An end year in the future is an expected graduation. */
export function EducationSection({ userId, profile }: { userId: string; profile: PublicProfile }) {
  const save = useProfileSave(userId);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EducationInput, unknown, EducationOutput>({
    resolver: zodResolver(educationFormSchema),
    mode: 'onTouched',
    defaultValues: toValues(profile),
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'education' });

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

  const listError = errors.education?.message ?? errors.education?.root?.message;

  return (
    <SectionForm
      id="education"
      description="Leave the end year empty if you're still studying with no date in mind."
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      savedMessage={saved}
      rootError={errors.root?.server?.message}
    >
      {fields.length === 0 && <p className="text-muted">No education yet.</p>}

      {fields.map((field, index) => {
        const entryErrors = errors.education?.[index];
        return (
          <fieldset
            key={field.id}
            className="flex flex-col gap-4 rounded-2xl border-2 border-line p-4 pt-2 sm:px-5"
          >
            <legend className="px-1.5 font-semibold">Entry {index + 1}</legend>
            <TextField
              label="School"
              error={entryErrors?.school?.message}
              {...register(`education.${index}.school`)}
            />
            <TextField
              label="Degree"
              error={entryErrors?.degree?.message}
              {...register(`education.${index}.degree`)}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Start year"
                inputMode="numeric"
                placeholder="2020"
                error={entryErrors?.startYear?.message}
                {...register(`education.${index}.startYear`)}
              />
              <TextField
                label="End year (optional)"
                inputMode="numeric"
                placeholder="2024"
                error={entryErrors?.endYear?.message}
                {...register(`education.${index}.endYear`)}
              />
            </div>
            <button
              type="button"
              onClick={() => remove(index)}
              className={`${buttonClass({ size: 'small' })} self-start`}
            >
              Remove entry {index + 1}
            </button>
          </fieldset>
        );
      })}

      {listError && <p className="text-small font-medium text-danger">{listError}</p>}

      <button
        type="button"
        onClick={() => append(emptyEntry)}
        disabled={fields.length >= MAX_EDUCATION_ENTRIES}
        className={`${buttonClass({ size: 'small' })} self-start`}
      >
        Add education
      </button>
    </SectionForm>
  );
}
