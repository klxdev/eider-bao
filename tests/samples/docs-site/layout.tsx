import type { ComponentChildren } from 'preact';

export interface Page { slug: string; title: string; order: number; draft: boolean; html: string }

function Nav({ pages, current }: { pages: Page[]; current: Page }) {
  return (
    <nav>
      {pages.map((p) => (
        <a key={p.slug} href={`${p.slug}.html`} aria-current={p === current ? 'page' : undefined}>{p.title}</a>
      ))}
    </nav>
  );
}

const Shell = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <html lang="en">
    <head><meta charset="utf-8" /><title>{title} &middot; Docs</title></head>
    <body>{children}</body>
  </html>
);

export function Layout({ page, pages }: { page: Page; pages: Page[] }) {
  const props = { pages, current: page };
  return (
    <Shell title={page.title}>
      <Nav {...props} />
      <main dangerouslySetInnerHTML={{ __html: page.html }} />
      {/* the last page has no "next" link */}
      {pages.at(-1) !== page && <footer>Next: {pages[pages.indexOf(page) + 1]!.title}</footer>}
    </Shell>
  );
}
