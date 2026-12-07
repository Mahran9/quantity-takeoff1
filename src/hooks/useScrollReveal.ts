import { useEffect, RefObject } from "react";

/**
 * Cards on a screen rise into view as they scroll in, one after another (like the Metals Calculator).
 * Runs again when `key` changes (the screen). Without IntersectionObserver, with reduced motion or when printing,
 * nothing is hidden: the classes are only added where the effect can run, and an element that loses them is
 * simply visible.
 */
export function useScrollReveal(root: RefObject<HTMLElement | null>, key: unknown) {
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const targets: HTMLElement[] = [];
    let batch = 0;
    const io = new IntersectionObserver(
      (entries) => {
        batch = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const t = entry.target as HTMLElement;
          t.style.setProperty("--i", String(Math.min(batch++, 5)));
          t.classList.add("is-in");
          io.unobserve(t);
        }
      },
      { threshold: 0.06, rootMargin: "0px 0px -4% 0px" },
    );
    // Outer cards only (a card inside a card moves with it), at most 60 per screen; cards added later
    // (after data loads) are picked up as they appear.
    const watch = () => {
      el.querySelectorAll<HTMLElement>(".card").forEach((t) => {
        if (targets.length >= 60 || t.classList.contains("js-reveal") || t.parentElement?.closest(".card")) return;
        targets.push(t);
        t.classList.add("js-reveal");
        io.observe(t);
      });
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true, subtree: true });
    // Safety net: whatever is already on screen after a moment is shown even if the observer never fired.
    const timer = window.setTimeout(() => {
      targets.forEach((t) => { if (!t.classList.contains("is-in") && t.getBoundingClientRect().top < window.innerHeight) t.classList.add("is-in"); });
    }, 1500);
    return () => { io.disconnect(); mo.disconnect(); window.clearTimeout(timer); targets.forEach((t) => t.classList.remove("js-reveal", "is-in")); };
  }, [root, key]);
}
