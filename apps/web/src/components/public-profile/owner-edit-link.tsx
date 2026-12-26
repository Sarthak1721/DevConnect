import { ButtonLink } from '@/components/ui/button';

/** "Edit profile", only for the profile's owner: components/follows/profile-follow-bar.tsx decides. */
export function OwnerEditLink() {
  return (
    <ButtonLink href="/settings/profile" variant="primary">
      Edit profile
    </ButtonLink>
  );
}
