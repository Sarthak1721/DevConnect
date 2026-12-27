import { ButtonLink } from '@/components/ui/button';

/** "Edit profile", only for the profile's owner: components/follows/profile-follow-bar.tsx decides. */
export function OwnerEditLink({ className }: { className: string }) {
  return (
    <ButtonLink href="/settings/profile" variant="primary" className={className}>
      Edit profile
    </ButtonLink>
  );
}
