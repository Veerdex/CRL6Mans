import type { ReactNode } from "react";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { legalPlaceholdersRemaining } from "@/app/lib/legal";

const components: Components = {
  h2: ({ children }) => <h2 className="text-xl font-bold text-white mt-10 mb-3">{children}</h2>,
  h3: ({ children }) => <h3 className="font-semibold text-white mt-5 mb-2">{children}</h3>,
  p: ({ children }) => <p className="leading-relaxed mb-3">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5 space-y-1.5 mb-3">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1.5 mb-3">{children}</ol>,
  strong: ({ children }) => <strong className="text-white">{children}</strong>,
  a: ({ href, children }) => (
    <a href={href} className="text-indigo-400 hover:text-indigo-300 underline">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto mb-4">
      <table className="w-full text-sm border-collapse">{children}</table>
    </div>
  ),
  tr: ({ children }) => <tr className="border-b border-zinc-800 align-top">{children}</tr>,
  th: ({ children }) => <th className="py-2 pr-4 text-left font-medium text-zinc-300">{children}</th>,
  td: ({ children }) => <td className="py-2 pr-4">{children}</td>,
};

// Public, outside /dashboard: a visitor has to be able to read these before
// they log in, and the login page promises they agree to them. /rules shares
// the frame because the Terms incorporate the Rules.
export function PublicDocFrame({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-zinc-950 px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-3xl text-zinc-400">
        <nav className="mb-8 flex flex-wrap gap-4 text-sm">
          <Link href="/login" className="text-zinc-500 hover:text-zinc-300">← CRL West 6Mans</Link>
          <Link href="/terms" className="text-zinc-500 hover:text-zinc-300">Terms of Service</Link>
          <Link href="/privacy" className="text-zinc-500 hover:text-zinc-300">Privacy Policy</Link>
          <Link href="/rules" className="text-zinc-500 hover:text-zinc-300">Rules</Link>
          <Link href="/sponsor" className="text-zinc-500 hover:text-zinc-300">Become a Sponsor</Link>
        </nav>
        {children}
      </article>
    </main>
  );
}

export function LegalDocument({
  title,
  effective,
  markdown,
}: {
  title: string;
  effective: string;
  markdown: string;
}) {
  const placeholders = legalPlaceholdersRemaining();

  return (
    <PublicDocFrame>
        {placeholders.length > 0 && (
          <div className="mb-6 rounded-lg border border-amber-700/50 bg-amber-950/40 px-4 py-3 text-sm text-amber-300">
            Draft — not yet in effect. Unfilled: {placeholders.join(", ")}.
          </div>
        )}

        <h1 className="text-3xl font-bold text-white">{title}</h1>
        <p className="mt-2 mb-8 text-sm text-zinc-500">Effective {effective}</p>

        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {markdown}
        </ReactMarkdown>
    </PublicDocFrame>
  );
}
