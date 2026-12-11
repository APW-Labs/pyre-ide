import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface AtomSelectOption {
  value: string | number;
  label: string;
}

interface AtomSelectProps {
  value: string | number;
  options: AtomSelectOption[];
  onChange: (value: string | number) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  ariaLabel?: string;
}

interface MenuPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const MENU_MAX_HEIGHT = 264;
const GAP = 4;
const MARGIN = 8;
const MIN_MENU_WIDTH = 168;

/**
 * Theme-aware dropdown. Native <select> popups are drawn by GTK on WebKitGTK and
 * ignore CSS, so this renders its own list using the app's CSS variables.
 */
export const AtomSelect: React.FC<AtomSelectProps> = ({
  value,
  options,
  onChange,
  disabled = false,
  size = "md",
  ariaLabel,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<MenuPosition | null>(null);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const current = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const r = trigger.getBoundingClientRect();
    const wanted = Math.min(MENU_MAX_HEIGHT, options.length * 28 + 10);
    const spaceBelow = window.innerHeight - r.bottom - MARGIN - GAP;
    const spaceAbove = r.top - MARGIN - GAP;
    const openUp = spaceBelow < wanted && spaceAbove > spaceBelow;
    const width = Math.max(r.width, MIN_MENU_WIDTH);
    const left = Math.max(MARGIN, Math.min(r.left, window.innerWidth - width - MARGIN));
    const maxHeight = Math.max(96, Math.min(MENU_MAX_HEIGHT, openUp ? spaceAbove : spaceBelow));
    setPos(
      openUp
        ? { left, width, bottom: window.innerHeight - r.top + GAP, maxHeight }
        : { left, width, top: r.bottom + GAP, maxHeight },
    );
  }, [options.length]);

  const openMenu = () => {
    if (disabled) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    place();
    setOpen(true);
  };

  const closeMenu = () => setOpen(false);

  const choose = (index: number) => {
    const opt = options[index];
    if (opt) onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onScrollOrResize = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    (menuRef.current?.children[activeIndex] as HTMLElement | undefined)?.scrollIntoView({
      block: "nearest",
    });
  }, [open, activeIndex, pos]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        break;
      case "ArrowDown":
        e.preventDefault();
        setActiveIndex((i) => Math.min(options.length - 1, i + 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
        break;
      case "Home":
        e.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        e.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        choose(activeIndex);
        break;
      case "Tab":
        closeMenu();
        break;
    }
  };

  const host =
    (open && triggerRef.current?.closest<HTMLElement>(".atom-app-shell")) || document.body;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`pyre-select-trigger${size === "sm" ? " sm" : ""}${open ? " open" : ""}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className="pyre-select-value">{current?.label ?? ""}</span>
        <svg className="pyre-select-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && pos
        ? createPortal(
            <ul
              ref={menuRef}
              id={listId}
              role="listbox"
              className="pyre-select-menu"
              style={{
                left: pos.left,
                width: pos.width,
                top: pos.top,
                bottom: pos.bottom,
                maxHeight: pos.maxHeight,
              }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {options.map((opt, i) => (
                <li
                  key={String(opt.value)}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === selectedIndex}
                  className={`pyre-select-option${i === activeIndex ? " active" : ""}${
                    i === selectedIndex ? " selected" : ""
                  }`}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => choose(i)}
                >
                  <span>{opt.label}</span>
                  {i === selectedIndex && (
                    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                      <path d="M2.5 6.5 5 9l4.5-5.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </li>
              ))}
            </ul>,
            host,
          )
        : null}
    </>
  );
};