const REPOSITORY = 'https://github.com/Sarthak1721/DevConnect';

export function SiteFooter() {
  return (
    <footer className="border-t-2 border-surface text-small text-muted print:hidden">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-7 gap-y-2 px-4 py-5.5 sm:px-8 min-[56.25rem]:px-14">
        <p>DevConnect, made by Sarthak Kankarej in Pune</p>
        <ul className="flex gap-5.5">
          <li>
            <FooterLink href={REPOSITORY}>Source code</FooterLink>
          </li>
          <li>
            <FooterLink href={`${REPOSITORY}/tree/main/docs`}>How it is built</FooterLink>
          </li>
        </ul>
      </div>
    </footer>
  );
}

function FooterLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      rel="noopener noreferrer"
      className="inline-block rounded-md py-1 underline-offset-4 hover:underline"
    >
      {children}
    </a>
  );
}
