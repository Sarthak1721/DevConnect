import { ApiStatus } from '@/components/api-status';
import { buttonClass } from '@/components/ui/button';
import { COUNTED_ON, LOAD_TESTED_ON, PEOPLE_AT_ONCE, REPOSITORY, TESTS } from '@/lib/project-facts';
import { LastLines } from './lines';
import { stopBoxClass } from './stop';

const NUMBERS = [
  [TESTS.unit, 'unit tests'],
  [TESTS.integration, 'integration tests'],
  [TESTS.browser, 'browser tests'],
  [PEOPLE_AT_ONCE, 'people at once on a tenth of a CPU'],
] as const;

/** The end of the start page, in the colours the other way round: what was counted and measured. */
export function Band() {
  return (
    <section className="bg-ink text-canvas">
      <div className={`${stopBoxClass} gap-y-8.5 py-10 min-[56.25rem]:py-14`}>
        <LastLines />
        <div className="flex max-w-[330px] flex-[1_1_280px] flex-col items-start gap-4.5">
          <h2 className="text-stop">Built in the open, and measured</h2>
          <p className="text-canvas/80">
            DevConnect is a portfolio project. Its code, its decisions and its numbers are public.
          </p>
          <a
            href={REPOSITORY}
            rel="noopener noreferrer"
            className={`${buttonClass()} border-canvas! hover:bg-canvas/15! focus-visible:outline-canvas!`}
          >
            Read the source code
          </a>
        </div>
        <div className="grid flex-[999_1_260px] content-start gap-6.5 min-[56.25rem]:flex-[999_1_480px]">
          <ul className="grid grid-cols-2 gap-x-7.5 gap-y-6.5">
            {NUMBERS.map(([number, what]) => (
              <li key={what}>
                <strong className="block text-number font-extrabold tracking-[-0.05em]">
                  {number}
                </strong>{' '}
                <span className="text-canvas/80">{what}</span>
              </li>
            ))}
          </ul>
          <p className="text-small text-canvas/80">
            Tests counted on {COUNTED_ON}, load measured on {LOAD_TESTED_ON}. <ApiStatus />
          </p>
        </div>
      </div>
    </section>
  );
}
