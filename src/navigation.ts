export const entryHref = (id: string) => `#intrare/${id}`;

export function openEntry(id: string) {
  const destination = entryHref(id);
  if (location.hash === destination) return;

  const from = location.hash || '#azi';
  location.hash = destination;
  history.replaceState({ organizerEntry: destination, organizerReturn: from }, '');
}

export function entryReturn() {
  const { organizerEntry, organizerReturn } = history.state ?? {};
  return organizerEntry === location.hash && typeof organizerReturn === 'string'
    ? organizerReturn : undefined;
}
