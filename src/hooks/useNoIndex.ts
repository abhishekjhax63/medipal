/**
 * Adds a `noindex, nofollow` robots meta tag while a private page is mounted.
 *
 * Emergency and tracking pages must never appear in search results (spec §18).
 * A SPA cannot rely on per-route server headers, so the tag is managed here and
 * removed when the page unmounts.
 */

import { useEffect } from "react";

export function useNoIndex(): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const existing = document.querySelector<HTMLMetaElement>('meta[name="robots"][data-medipal-private]');
    const created = !existing;
    const meta = existing ?? document.createElement("meta");
    if (created) {
      meta.setAttribute("name", "robots");
      meta.setAttribute("data-medipal-private", "true");
      document.head.appendChild(meta);
    }
    const previous = meta.getAttribute("content");
    meta.setAttribute("content", "noindex, nofollow");
    return () => {
      if (created) meta.remove();
      else if (previous) meta.setAttribute("content", previous);
    };
  }, []);
}
