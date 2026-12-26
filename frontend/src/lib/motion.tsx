import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, animate, m, useMotionValue, useReducedMotion, type Transition } from "motion/react";

/*
  Beacon's motion system. Springs start from the value on screen and keep its velocity,
  so anything can be redirected halfway. Interface pieces overshoot a little; data never does.
  The matching CSS curves (--spring, --spring-soft, --smooth) live in tokens.css.
*/
export const springs = {
  select: { type: "spring", visualDuration: 0.26, bounce: 0.24 },
  move: { type: "spring", visualDuration: 0.32, bounce: 0.22 },
  sheet: { type: "spring", visualDuration: 0.34, bounce: 0.14 },
  leave: { type: "spring", visualDuration: 0.24, bounce: 0 },
  data: { type: "spring", visualDuration: 0.42, bounce: 0 },
} as const satisfies Record<string, Transition>;

/* Where a flick would come to rest, using scroll deceleration. Velocity is in px/s. */
export const project = (velocity: number, rate = 0.998) => (velocity / 1000) * rate / (1 - rate);

const rowSpring = "linear(0, 0.05, 0.162, 0.299, 0.436, 0.561, 0.668, 0.756, 0.825, 0.879, 0.919, 0.947, 0.968, 0.982, 0.991, 0.997, 1, 1.002, 1.003, 1.003, 1.003, 1.002, 1.002, 1.002, 1)";

/* One highlight that slides between a control's options. Mark each option with data-thumb. */
export function Thumb({ active, className }: { active: string; className: string }) {
  const node = useRef<HTMLSpanElement>(null);
  const placed = useRef<string | null>(null);
  const reduced = useReducedMotion();
  const x = useMotionValue(0), y = useMotionValue(0), width = useMotionValue(0), height = useMotionValue(0);
  const opacity = useMotionValue(0);

  useLayoutEffect(() => {
    const parent = node.current?.parentElement;
    if (!parent) return;
    const target = [...parent.children].find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.thumb === active);
    if (!target) { placed.current = null; opacity.jump(0); return; }
    const box = () => [[x, target.offsetLeft], [y, target.offsetTop], [width, target.offsetWidth], [height, target.offsetHeight]] as const;
    if (placed.current !== null && placed.current !== active && !reduced) {
      for (const [value, to] of box()) animate(value, to, springs.select);
    } else {
      for (const [value, to] of box()) value.jump(to);
    }
    placed.current = active;
    opacity.jump(1);
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) { first = false; return; }
      for (const [value, to] of box()) value.jump(to);
    });
    observer.observe(parent);
    observer.observe(target);
    return () => observer.disconnect();
  }, [active, reduced, x, y, width, height, opacity]);

  return <m.span ref={node} className={className} aria-hidden="true" style={{ x, y, width, height, opacity }} />;
}

/*
  Slides keyed children (data-key) to their new places when a list is inserted into, sorted or trimmed.
  The animations are additive, so a new change blends with one still running.
*/
export function useListMotion(list: RefObject<HTMLElement | null>, { onlyAtTop }: { onlyAtTop?: RefObject<HTMLElement | null> } = {}) {
  const previous = useRef<Map<string, number> | null>(null);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const container = list.current;
    if (!container) { previous.current = null; return; }
    const items = [...container.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.key !== undefined);
    const before = previous.current;
    const after = new Map(items.map(el => [el.dataset.key!, el.offsetTop]));
    previous.current = after;
    if (!before || items.length > 400) return;
    // Rows shouldn't move under someone who has scrolled down to read them.
    if (onlyAtTop?.current && onlyAtTop.current.scrollTop > 4) return;
    const survivor = items.findIndex(el => before.has(el.dataset.key!));
    if (survivor === -1) return;
    const limit = (distance: number) => Math.max(-160, Math.min(160, distance));
    const key = items[survivor].dataset.key!;
    // Rows added on top ride down with the rest as one stream, so nothing overlaps.
    const stream = limit(before.get(key)! - after.get(key)!);
    items.forEach((el, index) => {
      const from = before.get(el.dataset.key!);
      if (from === undefined) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
        if (!reduced) el.animate([{ transform: `translateY(${index < survivor ? stream : -14}px)` }, { transform: "none" }], { duration: 480, easing: rowSpring, composite: "add" });
        return;
      }
      const shift = limit(from - after.get(el.dataset.key!)!);
      if (!shift || reduced) return;
      el.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: 480, easing: rowSpring, composite: "add" });
    });
  });
}

/* Gives a count a physical nudge when it rises. Repeated rises add up instead of restarting. */
export function Kick({ value, children, className }: { value: number | null; children: ReactNode; className?: string }) {
  const scale = useMotionValue(1);
  const previous = useRef(value);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (previous.current !== null && value !== null && value > previous.current && !reduced) {
      animate(scale, 1, { type: "spring", stiffness: 520, damping: 15, velocity: 4.5 });
    }
    previous.current = value;
  }, [value, scale, reduced]);
  return <m.span className={className ? `kick ${className}` : "kick"} style={{ scale }}>{children}</m.span>;
}

/* Cross-fades two states of an icon in the same spot. */
export function SwapIcon({ id, children }: { id: string; children: ReactNode }) {
  return <span className="swap" aria-hidden="true">
    <AnimatePresence initial={false}>
      <m.span key={id} initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1, transition: springs.select }}
        exit={{ opacity: 0, scale: 0.5, transition: { duration: 0.12 } }}>{children}</m.span>
    </AnimatePresence>
  </span>;
}

/* Which way an index last moved, so new content can enter from that side. */
export function useDirection(index: number) {
  const [track, setTrack] = useState({ index, direction: 0 });
  if (track.index !== index) {
    const next = { index, direction: Math.sign(index - track.index) };
    setTrack(next);
    return next.direction;
  }
  return track.direction;
}
