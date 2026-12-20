// Adapted from trsvar4i/archi-ui at 4a24b1b. Use links for navigation and native submit semantics.
import Link from "next/link";
import type { ReactNode, ButtonHTMLAttributes } from "react";
import "./archi.css";
function ArrowIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 8h11M9 4l4 4-4 4" />
    </svg>
  );
}

export function SlideIconButton({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link href={href} className={"btn ai-slide " + className}>
      <span className="ai-slide-label">
        <span>{children}</span>
        <span aria-hidden="true">{children}</span>
      </span>
      <span className="ai-slide-icon" aria-hidden="true">
        <ArrowIcon />
        <ArrowIcon />
      </span>
    </Link>
  );
}
export function ShineButton({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={"btn ai-shine " + className} {...props} />;
}
export function LiftCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={"ai-card ai-lift " + className}>{children}</div>;
}
