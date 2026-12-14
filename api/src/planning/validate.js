// A plan has to be possible before anyone sees it: every block is a known task, sits inside free time, and does not
// overlap another. Claude's proposals and hand edits go through the same check.

const MINUTE = 60_000;

/**
 * Splits blocks into the ones that work and the ones that do not, with the reason for each. `slotsByDay` are the free
 * slots (ms) the plan may use, `taskIds` the tasks it may mention. Blocks are { task_id, start, end } in ms. With `freeTime: false`
 * a block may sit outside free time (on a meeting, say), and with `overlap: true` on top of another block: that is for blocks you placed
 * yourself, which are yours to put anywhere.
 */
export function validateBlocks(blocks, { slotsByDay, taskIds, minMinutes = 5, freeTime = true, overlap = false }) {
  const slots = slotsByDay.flatMap((item) => item.slots);
  const valid = [];
  const problems = [];
  const reject = (block, reason) => problems.push({ block, reason });
  for (const block of [...blocks].sort((a, b) => a.start - b.start)) {
    if (!Number.isFinite(block.start) || !Number.isFinite(block.end) || block.end <= block.start) reject(block, 'it does not have a start and a later end');
    else if (!taskIds.has(Number(block.task_id))) reject(block, 'it is not one of the tasks that can be planned');
    else if ((block.end - block.start) / MINUTE < minMinutes) reject(block, `it is shorter than ${minMinutes} minutes`);
    else if (freeTime && !slots.some((slot) => block.start >= slot.start && block.end <= slot.end)) reject(block, 'it is not inside free time (a meeting, a break, or outside working hours)');
    else if (!overlap && valid.some((other) => block.start < other.end && block.end > other.start)) reject(block, 'it overlaps another block');
    else valid.push(block);
  }
  return { valid, problems };
}
