/**
 * Which repositories the featured form shows ticked.
 *
 * The form keeps the owner's unsaved choice as a draft (null = nothing unsaved) instead of copying
 * the saved set into state once. So a Refresh, which brings a new repository list but must not
 * remount the form, keeps the unsaved ticks on repositories still in the list and drops ticks on
 * repositories the refresh removed; with no draft, the form simply shows what is saved.
 */
export function featuredSelection(
  draft: ReadonlySet<number> | null,
  repositories: readonly { id: number; isFeatured: boolean }[],
): Set<number> {
  const isTicked = (repo: { id: number; isFeatured: boolean }) =>
    draft === null ? repo.isFeatured : draft.has(repo.id);
  return new Set(repositories.filter(isTicked).map((repo) => repo.id));
}
