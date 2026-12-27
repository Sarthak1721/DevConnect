import type { ReactNode } from 'react';
import { Button } from './button';
import { Page } from './page';

/** A whole page that couldn't be loaded: one sentence, and "Try again". */
export function PageFailure({
  title,
  children,
  retry,
}: {
  title: string;
  children: ReactNode;
  retry: () => void;
}) {
  return (
    <Page>
      <div role="alert" className="mb-4.5">
        <h1 className="mb-3.5 text-title">{title}</h1>
        <p className="text-muted">{children}</p>
      </div>
      <Button variant="primary" size="small" onClick={retry}>
        Try again
      </Button>
    </Page>
  );
}
