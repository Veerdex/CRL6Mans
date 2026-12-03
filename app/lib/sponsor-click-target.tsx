"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

// A sponsor click that can sit inside a card that is itself clickable. A real
// <a> can't nest inside the home page's <Link> cards (invalid HTML, and the
// browser splits the outer link apart), so this is a span acting as a link that
// stops the card from handling the same click.
export function SponsorClickTarget({
  href,
  external,
  label,
  className,
  children,
}: {
  href: string;
  external: boolean;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const go = () => {
    if (external) window.open(href, "_blank", "noopener,noreferrer");
    else router.push(href);
  };
  return (
    <span
      role="link"
      tabIndex={0}
      aria-label={label}
      title={label}
      className={`cursor-pointer ${className ?? ""}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        go();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        go();
      }}
    >
      {children}
    </span>
  );
}
