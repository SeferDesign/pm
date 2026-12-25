// How a place a new task can go is shown: "Eng" with "Team" beside it, rather than "Linear: Eng (team)". The logo says the source.
const kinds = { team: 'Team', project: 'Project', list: 'List', repo: 'Repository' };

export const destinationKey = (destination) => `${destination.source}:${destination.kind}:${destination.id}`;

/** { text, kind } for a destination as the API lists it ({ source, kind, label: "Linear: Eng (team)", or just "pm" }). */
export function destinationParts(destination) {
  return {
    text: destination.label.replace(/^[^:·]+(: | · )/, '').replace(/ \(team\)$/, ''), // brand-allow: parses the API's label
    // pm is just "pm": the project is already in context, and there is no list or repository to say.
    kind: destination.source === 'pm' ? null : kinds[destination.kind] || destination.kind
  };
}

/** Whether tasks made there can have a due date: GitHub issues have none. */
export const supportsDueDate = (destination) => Boolean(destination) && destination.source !== 'github';
