"use client";
// Adapted from trsvar4i/archi-ui @ 4a24b1b, rotating-plus-accordion and use-accordion.
import { useId, useEffect } from "react";
import { useCallback, useState } from "react";

export interface AccordionItemData {
  question: string;
  answer: string;
}

/** Shared open/close state for all accordion variants. */
export function useAccordion(allowMultiple: boolean, defaultOpen: number[]) {
  const [open, setOpen] = useState<number[]>(defaultOpen);

  const toggle = useCallback(
    (index: number) => {
      setOpen((current) => {
        if (current.includes(index)) return current.filter((i) => i !== index);
        return allowMultiple ? [...current, index] : [index];
      });
    },
    [allowMultiple],
  );

  return { setOpen, isOpen: (index: number) => open.includes(index), toggle };
}

export interface RotatingPlusAccordionProps {
  items: AccordionItemData[];
  className?: string;
  allowMultiple?: boolean;
  defaultOpen?: number[];
  /** Rotation and height duration in ms. */
  duration?: number;
}

/** FAQ where a plus sign turns into a cross as the panel opens. Height uses the grid-row transition. */
export function RotatingPlusAccordion({
  items,
  className,
  allowMultiple = false,
  defaultOpen = [],
  duration = 300,
}: RotatingPlusAccordionProps) {
  const baseId = useId();
  const { isOpen, toggle, setOpen } = useAccordion(allowMultiple, defaultOpen);
  useEffect(() => {
    const openPrivacy = () => {
      if (location.hash === "#key-privacy") setOpen([3]);
    };
    openPrivacy();
    window.addEventListener("hashchange", openPrivacy);
    return () => window.removeEventListener("hashchange", openPrivacy);
  }, [setOpen]);

  return (
    <div
      className={"ai-acc " + (className || "")}
      style={{ "--ai-dur": duration + "ms" } as React.CSSProperties}
    >
      {items.map((item, index) => {
        const open = isOpen(index);
        const triggerId = `${baseId}-t${index}`;
        const panelId = `${baseId}-p${index}`;
        return (
          <div
            id={index === 3 ? "key-privacy" : undefined}
            key={item.question}
            className={"ai-acc-item " + (open ? "is-open" : "")}
          >
            <h3 className="ai-acc-heading">
              <button
                id={triggerId}
                type="button"
                className="ai-acc-trigger"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => toggle(index)}
              >
                <span>{item.question}</span>
                <span className="ai-plus-icon" aria-hidden="true" />
              </button>
            </h3>
            <div className={"ai-acc-panel " + (open ? "is-open" : "")}>
              <div
                id={panelId}
                role="region"
                aria-labelledby={triggerId}
                inert={!open}
              >
                <p className="ai-acc-answer">{item.answer}</p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
