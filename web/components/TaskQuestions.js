import DecisionRequest from './DecisionRequest.js';

/** What the task's agents are asking (or what was just answered), right under the description. */
export default function TaskQuestions({ task }) {
  return (task.thread_states || []).map((thread) => <DecisionRequest key={thread.id} taskId={task.id} thread={thread} named={(task.thread_states || []).length > 1} />);
}
