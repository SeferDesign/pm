'use client';

import { useEffect } from 'react';
import { apiFetch } from '../lib/client-api.js';
import { browserChangeEvent, browserStorageKey, newestId, notificationLink, notificationsToShow, readBrowserSetting } from '../lib/notifications.js';

const everyMs = 30_000;

/**
 * Shows a browser notification for each new one while pm is open, when this browser has been switched on (Settings > Notifications).
 * It looks every 30 seconds while the tab is visible, and keeps what it has shown in localStorage so a notification appears once.
 */
export default function BrowserNotifications() {
  useEffect(() => {
    let timer = null;
    let looking = false;
    const read = () => readBrowserSetting(window.localStorage.getItem(browserStorageKey));
    async function look() {
      const setting = read();
      if (looking || !setting.enabled || !('Notification' in window) || window.Notification.permission !== 'granted' || document.visibilityState !== 'visible') return;
      looking = true;
      try {
        const inbox = await apiFetch(`/notifications?after=${setting.lastId}&limit=20`);
        for (const item of notificationsToShow(inbox.notifications, setting.lastId)) {
          const shown = new window.Notification(item.title, { body: item.body ? String(item.body).split('\n')[0] : undefined, tag: `pm-${item.id}` });
          const link = notificationLink(item.url, window.location.origin);
          shown.onclick = () => {
            window.focus();
            if (link) window.location.assign(link);
            shown.close();
          };
        }
        const lastId = newestId(inbox.notifications, setting.lastId);
        if (lastId !== setting.lastId) window.localStorage.setItem(browserStorageKey, JSON.stringify({ enabled: true, lastId }));
      } catch {
        // Try again at the next look.
      } finally {
        looking = false;
      }
    }
    function restart() {
      clearInterval(timer);
      if (!read().enabled) return;
      look();
      timer = setInterval(look, everyMs);
    }
    restart();
    window.addEventListener(browserChangeEvent, restart);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener(browserChangeEvent, restart);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);
  return null;
}
