// The Workflows' shared routes: AI drafts (a recap, a status note, an away message) are asked for by each Workflow and read here.
import { readDraft } from '../workflows/drafts.js';
import { fail } from './inputs.js';

export function workflowsRoutes({ store, v1 }) {
  // The answer to a draft: `status` (queued, running, done, failed or expired), and once done the `subject` and `body`.
  v1.get('/workflows/drafts/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || !launch.options?.draft) fail(404, 'Draft not found');
    res.json({
      id: launch.id, status: launch.status, purpose: launch.options.purpose, ref: launch.options.ref ?? null,
      draft: launch.status === 'done' ? readDraft(launch.output) : null,
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'Mac helper did not pick this up. Is it running?' : null
    });
  });
}
