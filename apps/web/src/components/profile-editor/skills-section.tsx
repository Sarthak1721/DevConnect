'use client';

import {
  findSkillNameProblem,
  MAX_SKILLS,
  normalizeSkillName,
  type PublicProfile,
  slugify,
} from '@devconnect/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useState } from 'react';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { refreshPublicProfile } from '@/lib/actions/refresh-public-profile';
import { buttonClass } from '@/components/ui/button';
import { fieldEdge } from '@/components/ui/field';
import { ApiRequestError } from '@/lib/api-client';
import { matchApiDetails } from '@/lib/form-errors';
import { moveItem } from '@/lib/list';
import { queryKeys, replaceOwnSkills, searchSkills } from '@/lib/profile-api';
import { getAccessToken } from '@/lib/session';
import { SectionForm } from './section-form';
import { savedMessage } from './use-profile-save';

const SKILL_PATH = /^skills\.\d+$/;
const isSkillPath = (path: string): path is `skills.${number}` => SKILL_PATH.test(path);

/**
 * Skills: an ordered list of up to 20, saved as a whole (PUT). Add with autocomplete, remove, and
 * move up or down with buttons, so the order can be changed from the keyboard (drag and drop
 * can't).
 *
 * The add field follows the ARIA combobox pattern: arrow keys move through the suggestions
 * (aria-activedescendant), Enter adds, Escape closes. Changes are announced in a polite live
 * region ("TypeScript moved to position 2 of 5").
 */
export function SkillsSection({ userId, profile }: { userId: string; profile: PublicProfile }) {
  const queryClient = useQueryClient();
  const [items, setItems] = useState(() => profile.skills.map((skill) => skill.name));
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Map<number, string>>(new Map());
  const [rootError, setRootError] = useState<string | undefined>();
  const [announcement, setAnnouncement] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);

  const ids = useId();
  const inputId = `${ids}-input`;
  const listId = `${ids}-suggestions`;
  const hintId = `${ids}-hint`;
  const errorId = `${ids}-error`;

  // Ask the API only once typing pauses. Each query string has its own key: when the key changes,
  // the previous request has no more observers and TanStack Query aborts it (through the signal).
  const query = useDebouncedValue(draft.trim(), 250);
  const search = useQuery({
    queryKey: queryKeys.skillSearch(query),
    queryFn: ({ signal }) => searchSkills(query, signal),
    enabled: query.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData, // keep the old list on screen while the next one loads
  });
  const chosen = new Set(items.map(slugify));
  const suggestions =
    draft.trim() === '' ? [] : (search.data ?? []).filter((skill) => !chosen.has(skill.slug));
  const showList = listOpen && suggestions.length > 0;
  const full = items.length >= MAX_SKILLS;

  const save = useMutation({ mutationFn: replaceOwnSkills });

  // Move keyboard focus after the list re-renders (e.g. onto the moved item's button).
  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget)?.focus();
  }, [focusTarget, items]);

  function changeItems(next: string[], message: string) {
    setItems(next);
    setItemErrors(new Map());
    setSaved(null);
    setAnnouncement(message);
  }

  function add(raw: string) {
    const name = normalizeSkillName(raw);
    const problem = findSkillNameProblem(name);
    const existing = items.findIndex((item) => slugify(item) === slugify(name));
    const error =
      problem ??
      (existing !== -1 ? `Already in your list as #${existing + 1}.` : undefined) ??
      (full ? `You can list at most ${MAX_SKILLS} skills.` : undefined);
    if (error) {
      setDraftError(error);
      return;
    }
    changeItems([...items, name], `${name} added. ${items.length + 1} of ${MAX_SKILLS} skills.`);
    setDraft('');
    setDraftError(null);
    setListOpen(false);
    setActiveIndex(-1);
  }

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    const name = items[index];
    if (name === undefined || target < 0 || target >= items.length) return;
    changeItems(
      moveItem(items, index, target),
      `${name} moved to position ${target + 1} of ${items.length}.`,
    );
    // Stay on the same button for the moved item; at the top or bottom that button is disabled,
    // so take the other one.
    const atEdge = (delta === -1 && target === 0) || (delta === 1 && target === items.length - 1);
    const direction = (delta === -1) !== atEdge ? 'up' : 'down';
    setFocusTarget(`${ids}-${target}-${direction}`);
  }

  function remove(index: number) {
    const name = items[index];
    if (name === undefined) return;
    const next = items.filter((_, i) => i !== index);
    changeItems(next, `${name} removed. ${next.length} of ${MAX_SKILLS} skills.`);
    setFocusTarget(
      next.length === 0 ? inputId : `${ids}-${Math.min(index, next.length - 1)}-remove`,
    );
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setListOpen(true);
      if (suggestions.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => (current + step + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter') {
      event.preventDefault(); // add the skill, don't submit the form
      const active = showList ? suggestions[activeIndex] : undefined;
      add(active?.name ?? draft);
    } else if (event.key === 'Escape') {
      setListOpen(false);
      setActiveIndex(-1);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(null);
    setRootError(undefined);
    setItemErrors(new Map());
    setIsSaving(true);
    try {
      const stored = await save.mutateAsync(items);
      setItems(stored.map((skill) => skill.name)); // display names as stored ("node.JS" → "Node.js")
      queryClient.setQueryData<PublicProfile>(
        queryKeys.ownProfile(userId),
        (old) => old && { ...old, skills: stored },
      );
      const publicPageUpdated = await refreshPublicProfile(getAccessToken()).catch(() => false);
      setSaved(savedMessage(publicPageUpdated));
    } catch (error) {
      if (!(error instanceof ApiRequestError)) {
        setRootError('Something went wrong. Please try again.');
        return;
      }
      const details = matchApiDetails(error.details, isSkillPath);
      if (details.length === 0) setRootError(error.message);
      setItemErrors(
        new Map(details.map((detail) => [Number(detail.path.split('.')[1]), detail.message])),
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <SectionForm
      id="skills"
      description={`Up to ${MAX_SKILLS}, in the order you want them shown.`}
      onSubmit={(event) => void onSubmit(event)}
      isSubmitting={isSaving}
      savedMessage={saved}
      rootError={rootError}
    >
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {items.length === 0 ? (
        <p className="text-muted">No skills yet.</p>
      ) : (
        <ol className="divide-y-2 divide-line rounded-2xl border-2 border-line">
          {items.map((name, index) => {
            const itemError = itemErrors.get(index);
            return (
              <li key={slugify(name)} className="py-2 pr-2 pl-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mr-auto min-w-0 font-medium wrap-anywhere">
                    <span className="text-muted">{index + 1}.</span> {name}
                  </span>
                  <button
                    id={`${ids}-${index}-up`}
                    type="button"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                    aria-label={`Move ${name} up`}
                    className={buttonClass({ size: 'small' })}
                  >
                    ↑
                  </button>
                  <button
                    id={`${ids}-${index}-down`}
                    type="button"
                    onClick={() => move(index, 1)}
                    disabled={index === items.length - 1}
                    aria-label={`Move ${name} down`}
                    className={buttonClass({ size: 'small' })}
                  >
                    ↓
                  </button>
                  <button
                    id={`${ids}-${index}-remove`}
                    type="button"
                    onClick={() => remove(index)}
                    aria-label={`Remove ${name}`}
                    className={buttonClass({ size: 'small' })}
                  >
                    Remove
                  </button>
                </div>
                {itemError && (
                  <p className="mt-1 text-small font-medium text-danger">{itemError}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="self-start text-small font-semibold">
          Add a skill
        </label>
        <div className="relative flex items-center gap-2">
          <input
            id={inputId}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={listId}
            aria-activedescendant={
              showList && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined
            }
            aria-invalid={draftError ? true : undefined}
            aria-describedby={draftError ? `${hintId} ${errorId}` : hintId}
            value={draft}
            disabled={full}
            onChange={(event) => {
              setDraft(event.target.value);
              setDraftError(null);
              setListOpen(true);
              setActiveIndex(-1);
            }}
            onKeyDown={onInputKeyDown}
            onFocus={() => setListOpen(true)}
            onBlur={() => setListOpen(false)}
            className={`min-h-12.5 w-full min-w-0 px-4 disabled:opacity-50 ${fieldEdge(draftError)}`}
          />
          <button
            type="button"
            onClick={() => add(draft)}
            disabled={full || draft.trim() === ''}
            className={buttonClass({ size: 'small' })}
          >
            Add
          </button>
          <ul
            id={listId}
            role="listbox"
            aria-label="Matching skills"
            hidden={!showList}
            className="absolute top-full left-0 z-10 mt-2 w-full rounded-[18px] border-2 border-ink bg-canvas p-2"
          >
            {suggestions.map((skill, index) => (
              <li
                key={skill.slug}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                // mousedown would move focus off the input (and close the list) before click.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => add(skill.name)}
                className={`cursor-pointer rounded-xl px-3.5 py-2 hover:bg-surface ${index === activeIndex ? 'bg-surface' : ''}`}
              >
                {skill.name}
              </li>
            ))}
          </ul>
        </div>
        <p id={hintId} className="text-small text-muted">
          {full
            ? `You have ${MAX_SKILLS} skills, the most allowed. Remove one to add another.`
            : 'Type to see matching skills; press Enter to add.'}
        </p>
        {draftError && (
          <p id={errorId} className="text-small font-medium text-danger">
            {draftError}
          </p>
        )}
      </div>
    </SectionForm>
  );
}
