import { currencies } from "./format";
import type { Product } from "./types";

export type Line = {
  key: number;
  product?: Product;
  name: string;
  price: string;
  qty: string;
};
type Draft = {
  lines: Line[];
  note: string;
  reference: string;
  currency: string;
};

const key = (id: string) => "zec:local-draft:v1:" + id;
export function readDraft(id: string): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(key(id)) || "null");
    if (
      !d ||
      !currencies.includes(d.currency) ||
      typeof d.note !== "string" ||
      typeof d.reference !== "string" ||
      !Array.isArray(d.lines) ||
      !d.lines.length ||
      d.lines.length > 50
    )
      return null;
    if (
      !d.lines.every(
        (l: Line) =>
          [l.name, l.price, l.qty].every((v) => typeof v === "string") &&
          Number.isSafeInteger(l.key) &&
          (!l.product ||
            (typeof l.product.id === "string" &&
              typeof l.product.name === "string")),
      )
    )
      return null;
    return d;
  } catch {
    return null;
  }
}
export function writeDraft(id: string, draft: Draft) {
  try {
    sessionStorage.setItem(key(id), JSON.stringify(draft));
  } catch {
    /* Storage may be disabled. Continue in memory. */
  }
}
export function clearDraft(id: string) {
  try {
    sessionStorage.removeItem(key(id));
  } catch {
    /* Storage unavailable. */
  }
}
