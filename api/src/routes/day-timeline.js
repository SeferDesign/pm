import { dayTimeline } from '../day-timeline.js';
import { isDay } from '../planning/time.js';
import { fail } from './inputs.js';

export function dayTimelineRoutes({ store, v1 }) {
  v1.get('/day-timeline', async (req, res) => {
    const day = req.query.day ? String(req.query.day) : null;
    if (day && !isDay(day)) fail(400, 'day is a date like 2026-12-14');
    res.json(await dayTimeline({ store, userId: req.authUserId ?? null }, { day }));
  });
}
