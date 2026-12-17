// The two types of agent pm starts, and which one a button offers first. A type is remembered from what was last started: on a task (its own
// latest launch), else on its project (the latest on any of its tasks), as the API says (`last_agent_type`). With nothing started yet, coding
// is first where there is a repository folder to work in, and research where there is none.

export const agentTypeLabels = { coding: 'Code', research: 'Research' };

/**
 * The type to offer first: the last one used, if it can be used here (`canCode`: the project has a folder; `canResearch`: the source takes
 * comments), else coding when it can, else research; null when neither can.
 */
export function suggestedAgentType({ last, canCode, canResearch }) {
  if (last === 'research' && canResearch) return 'research';
  if (last === 'coding' && canCode) return 'coding';
  if (canCode) return 'coding';
  return canResearch ? 'research' : null;
}
