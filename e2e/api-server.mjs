// The API for the browser smoke test: the real app on an in-memory store with one user and a little data, so nothing here can touch
// the running stack's database. Started by playwright.config.mjs.
import bcrypt from 'bcryptjs';
import { user } from './user.mjs';
import { createApp } from '../api/src/app.js';
import { MemoryStore } from '../api/test-support/memory-store.js';

const store = new MemoryStore();
store.users.push({ id: 1, email: user.email, encrypted_password: await bcrypt.hash(user.password, 4), otp_required_for_login: false });
const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['acme/site'], github_repo: 'acme/site' });
const today = new Date().toISOString().slice(0, 10);
await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 'acme/site', external_id: 'acme/site#7', seen_at: 'z', status: 'open', kind: 'issue', state: 'open', title: 'Move DNS', due_date: today });

const app = createApp({ store, apiAccessToken: 'smoke-token', buildEnv: 'local', settings: {}, sync: async () => ({}), trustProxy: 1, corsAllowedOrigins: [`http://127.0.0.1:${process.env.WEB_PORT || 3190}`] });
const port = Number(process.env.API_PORT || 3191);
app.listen(port, '127.0.0.1', () => console.log(`smoke API on ${port}`));
