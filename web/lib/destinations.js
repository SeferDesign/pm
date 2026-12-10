// How a place a new task can go is shown: "Eng" with "Team" beside it, rather than "Linear · Eng (team)". The logo says the source.
const kinds = { team: 'Team', project: 'Project', list: 'List', repo: 'Repository' };

export const sourceNames = { github: 'GitHub', clickup: 'ClickUp', linear: 'Linear', jira: 'Jira' };

export const destinationKey = (destination) => `${destination.source}:${destination.kind}:${destination.id}`;

/** { text, kind } for a destination as the API lists it ({ source, kind, label: "Linear · Eng (team)" }). */
export function destinationParts(destination) {
  return {
    text: destination.label.replace(/^[^·]+· /, '').replace(/ \(team\)$/, ''),
    kind: kinds[destination.kind] || destination.kind
  };
}

/** Whether tasks made there can have a due date: GitHub issues have none. */
export const supportsDueDate = (destination) => Boolean(destination) && destination.source !== 'github';
