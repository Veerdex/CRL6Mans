"use client";

import { useState } from "react";

export function PromoCopyButton({
  code,
  label,
  className = "text-xs font-mono px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-colors",
}: {
  code: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  function handleCopy(e: React.MouseEvent) {
    // Also used inside clickable cards, which would otherwise open on the same click.
    e.stopPropagation();
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <button type="button" onClick={handleCopy} title={`Copy ${code}`} className={className}>
      {copied ? "Copied!" : (label ?? `Code: ${code}`)}
    </button>
  );
}
