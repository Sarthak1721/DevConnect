import { Button } from './button';

/** Something couldn't be loaded: one sentence, and a way on. */
export function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3.5">
      <p role="alert">{message}</p>
      <Button size="small" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
