/** The views the sidebar lists: all but the ones set to hide while empty that list nothing (`counted` is `GET /tasks/views`). */
export function sidebarViews(views, counted) {
  const counts = new Map((counted || []).map((view) => [view.id, view.count]));
  return views.map((view) => ({ ...view, empty: Boolean(view.hide_when_empty) && counts.get(view.id) === 0 }));
}
