// The MySQL store: every query pm makes. Routes and the sync call these methods and never write SQL themselves.
// The queries live in ./store, one module for each area; they are attached to the class below so callers keep using one
// flat store API.
import { getPool } from './pool.js';
import { usersMethods } from './store/users.js';
import { credentialsMethods } from './store/credentials.js';
import { oauthMethods } from './store/oauth.js';
import { notificationsMethods } from './store/notifications.js';
import { clientsMethods } from './store/clients.js';
import { projectsMethods } from './store/projects.js';
import { tasksMethods } from './store/tasks.js';
import { calendarsMethods } from './store/calendars.js';
import { plansMethods } from './store/plans.js';
import { autoPlansMethods } from './store/auto-plans.js';
import { launchesMethods } from './store/launches.js';
import { pmNotesMethods } from './store/pm-notes.js';
import { syncSettingsMethods } from './store/sync-settings.js';
import { accountsMethods } from './store/accounts.js';
import { usageMethods } from './store/usage.js';
import { imagesMethods } from './store/images.js';
import { wrapUpsMethods } from './store/wrap-ups.js';
import { taskEmailsMethods } from './store/task-emails.js';
import { taskCommentsMethods } from './store/task-comments.js';
import { schedulesMethods } from './store/schedules.js';
import { overnightMethods } from './store/overnight.js';
import { spanMethods } from './store/spans.js';
import { reviewsMethods } from './store/reviews.js';

export { projectStatuses, clientStatuses, agentApps, defaultAgentApp, researchApps, defaultResearchApp, agentTypeOfAction, launchActions, sqlTime, threadIdOf, externalKey, prStatus, presentTask } from './store/shared.js';

export class MySqlStore {
  constructor(pool = getPool()) {
    this.pool = pool;
  }

  async query(sql, values = []) {
    const [rows] = await this.pool.query(sql, values);
    return rows;
  }
}

const modules = [
  clientsMethods, projectsMethods, tasksMethods, calendarsMethods, plansMethods, autoPlansMethods, launchesMethods, pmNotesMethods, syncSettingsMethods,
  accountsMethods, usersMethods, credentialsMethods, oauthMethods, notificationsMethods, usageMethods, imagesMethods, wrapUpsMethods, taskEmailsMethods, taskCommentsMethods, schedulesMethods, overnightMethods, spanMethods, reviewsMethods
];
for (const methods of modules) {
  for (const [name, method] of Object.entries(methods)) {
    if (Object.hasOwn(MySqlStore.prototype, name)) throw new Error(`Duplicate store method: ${name}`);
    Object.defineProperty(MySqlStore.prototype, name, { value: method, writable: true, configurable: true });
  }
}
