// Adapted from trsvar4i/archi-ui at 4a24b1b. Use links for navigation and native submit semantics.
import Link from "next/link";
import type { ReactNode, ButtonHTMLAttributes } from "react";
import "./archi.css";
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
