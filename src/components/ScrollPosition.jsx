"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const storageKey = "magizh-page-scroll";

export default function ScrollPosition() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const route = pathname + (searchParams.toString() ? `?${searchParams}` : "");
  const initialPosition = useRef(null);

  useEffect(() => {
    const previousRestoration = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => { history.scrollRestoration = previousRestoration; };
  }, []);

  useEffect(() => {
    let target = 0;
    // Only the first route after a document reload may restore a saved position.
    const navigation = performance.getEntriesByType("navigation")[0];
    if (initialPosition.current === null) {
      initialPosition.current = { route, y: 0 };
      if (navigation?.type === "reload") {
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey));
        if (saved?.route === route && Number.isFinite(saved.y)) initialPosition.current.y = Math.max(0, saved.y);
      } catch { /* Storage may be unavailable in private browsing. */ }
      }
    }
    if (initialPosition.current.route === route) target = initialPosition.current.y;

    let restoring = true;
    const save = () => {
      if (restoring) return;
      try { sessionStorage.setItem(storageKey, JSON.stringify({ route, y: window.scrollY })); }
      catch { /* Scrolling still works when storage is unavailable. */ }
    };
    const restore = () => {
      window.scrollTo({ top: target, left: 0, behavior: "instant" });
      if (document.documentElement.scrollHeight - innerHeight >= target) finish();
    };
    const finish = () => {
      restoring = false;
      observer.disconnect();
      clearTimeout(timeout);
      initialPosition.current = { route, y: 0 };
      save();
    };
    
    // Data and images can make the page taller after hydration.
    const observer = new ResizeObserver(() => { if (restoring) restore(); });
    const timeout = setTimeout(finish, 15000);
    observer.observe(document.body);
    restore();
    const interrupt = () => { if (restoring) finish(); };
    window.addEventListener("scroll", save, { passive: true });
    window.addEventListener("pagehide", save);
    window.addEventListener("wheel", interrupt, { passive: true });
    window.addEventListener("touchstart", interrupt, { passive: true });
    window.addEventListener("keydown", interrupt);
    return () => {
      observer.disconnect();
      clearTimeout(timeout);
      window.removeEventListener("scroll", save);
      window.removeEventListener("pagehide", save);
      window.removeEventListener("wheel", interrupt);
      window.removeEventListener("touchstart", interrupt);
      window.removeEventListener("keydown", interrupt);
    };
  }, [route]);

  return null;
}
