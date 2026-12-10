import { useCallback, useEffect, useState } from 'react';
import { readStorageBoolean, writeStorageBoolean } from '../lib/storage';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'agentflow.sidebar.collapsed';

export function useSidebarState() {
  const [collapsed, setCollapsed] = useState<boolean>(() =>
    readStorageBoolean(SIDEBAR_COLLAPSED_STORAGE_KEY, false),
  );
  const [mobileOpen, setMobileOpen] = useState(false);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      writeStorageBoolean(SIDEBAR_COLLAPSED_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const openMobile = useCallback(() => setMobileOpen(true), []);
  const closeMobile = useCallback(() => setMobileOpen(false), []);

  useEffect(() => {
    if (!mobileOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  return {
    collapsed,
    toggleCollapsed,
    mobileOpen,
    openMobile,
    closeMobile,
  };
}
