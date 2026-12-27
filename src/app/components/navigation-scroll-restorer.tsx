'use client';

import { useEffect } from 'react';

const STORAGE_PREFIX = 'gamejam-navigation-scroll:';
const PENDING_ROUTE_KEY = `${STORAGE_PREFIX}pending-route`;
const NAVIGATING_FROM_KEY = `${STORAGE_PREFIX}navigating-from`;

function routeKey() {
  return `${window.location.pathname}${window.location.search}`;
}

function readSessionValue(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionValue(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Scroll restoration remains a browser preference when storage is unavailable.
  }
}

function removeSessionValue(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Scroll restoration remains a browser preference when storage is unavailable.
  }
}

function restorePendingRoute() {
  const target = readSessionValue(PENDING_ROUTE_KEY);
  const storedPosition = target ? readSessionValue(`${STORAGE_PREFIX}${target}`) : null;
  if (!target || storedPosition === null) {
    removeSessionValue(PENDING_ROUTE_KEY);
    return;
  }

  const position = Number(storedPosition);
  if (!Number.isFinite(position)) {
    removeSessionValue(PENDING_ROUTE_KEY);
    return;
  }

  let attempts = 0;
  let stableFrames = 0;
  const restore = () => {
    if (routeKey() !== target) return;
    attempts += 1;
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    if (maxScroll >= position) {
      if (Math.abs(window.scrollY - position) <= 1) {
        stableFrames += 1;
      } else {
        window.scrollTo({ top: position, behavior: 'instant' });
        stableFrames = 0;
      }
    }

    if (stableFrames >= 6 || attempts >= 20) {
      removeSessionValue(PENDING_ROUTE_KEY);
      return;
    }
    window.setTimeout(restore, 50);
  };

  window.setTimeout(restore, 50);
}

export function NavigationScrollRestorer() {
  useEffect(() => {
    const savePosition = () => {
      const currentRoute = routeKey();
      const pending = readSessionValue(PENDING_ROUTE_KEY);
      const navigatingFrom = readSessionValue(NAVIGATING_FROM_KEY);
      if (pending || navigatingFrom === currentRoute) return;
      writeSessionValue(`${STORAGE_PREFIX}${currentRoute}`, String(window.scrollY));
    };
    const markHistoryNavigation = () => {
      removeSessionValue(NAVIGATING_FROM_KEY);
      writeSessionValue(PENDING_ROUTE_KEY, routeKey());
      restorePendingRoute();
    };
    const saveBeforeLinkNavigation = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest('a[href]');
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return;

      const destination = new URL(link.href, window.location.href);
      const currentRoute = routeKey();
      const destinationRoute = `${destination.pathname}${destination.search}`;
      if (destination.origin !== window.location.origin || destinationRoute === currentRoute) return;

      writeSessionValue(`${STORAGE_PREFIX}${currentRoute}`, String(window.scrollY));
      writeSessionValue(NAVIGATING_FROM_KEY, currentRoute);
    };

    window.addEventListener('scroll', savePosition, { passive: true });
    window.addEventListener('popstate', markHistoryNavigation);
    document.addEventListener('click', saveBeforeLinkNavigation, true);
    savePosition();
    restorePendingRoute();
    return () => {
      window.removeEventListener('scroll', savePosition);
      window.removeEventListener('popstate', markHistoryNavigation);
      document.removeEventListener('click', saveBeforeLinkNavigation, true);
    };
  }, []);

  return null;
}
