/**
 * Shown while a profile loads. Generic on purpose (no name, nothing from the URL): it is part of
 * the page's static shell, the same for every profile.
 */
export function ProfileSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-wrap items-start gap-x-8 gap-y-5">
      <span aria-hidden="true" className="block size-21 shrink-0 rounded-full bg-line sm:size-33" />
      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-3.5 sm:flex-[1_1_560px]">
        <div aria-hidden="true" className="h-14 max-w-120 rounded-[9px] bg-surface sm:h-20" />
        <p role="status" className="text-small text-muted">
          Loading profile… If DevConnect has been quiet for a while, waking it can take up to a
          minute.
        </p>
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 *:h-4.5 *:rounded-[9px] *:bg-surface"
        >
          <div className="max-w-150" />
          <div className="max-w-100" />
        </div>
      </div>
    </div>
  );
}
