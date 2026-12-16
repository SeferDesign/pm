import NotificationsSettings from '../../../../components/NotificationsSettings.js';
import Notice from '../../../../components/Notice.js';
import { getApiData } from '../../../../lib/api.js';

export const metadata = { title: 'Account Notifications' };

export default async function AccountNotificationsPage() {
  const [settings, inbox, projects] = await Promise.all([getApiData('/notifications/settings'), getApiData('/notifications?limit=20'), getApiData('/projects')]);
  if (settings.error) return <Notice title="Notifications unavailable">{settings.error}</Notice>;
  return <NotificationsSettings initial={settings.data} initialInbox={inbox.data || { notifications: [], unseen: 0, seen_id: 0, latest_id: 0 }} projects={projects.data || []} />;
}
