'use client';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icons';

/** The browser's own print dialog, which also saves as PDF. How it looks on paper: the print: classes. */
export function PrintButton() {
  return (
    <Button onClick={() => window.print()}>
      <Icon name="print" size={19} />
      Print as a CV
    </Button>
  );
}
