import { DeadEnd } from '@/components/ui/dead-end';

/** Shown for an unknown or impossible username. */
export default function ProfileNotFound() {
  return (
    <DeadEnd title="No developer with this username" href="/" link="Go to DevConnect">
      Check the address, or the name may have changed.
    </DeadEnd>
  );
}
