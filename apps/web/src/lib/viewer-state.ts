/**
 * What the viewer sees of one item (a post, a user) over a page cached for everyone:
 *  - loading: the session or the viewer's state isn't known yet (cached values, no action yet);
 *  - anonymous: signed out (cached values, and a way to sign in);
 *  - ready: the API's live answer (state undefined: the item wasn't in it, e.g. just deleted, or
 *    the request failed).
 */
export type ViewerState<TState> =
  { status: 'loading' } | { status: 'anonymous' } | { status: 'ready'; state: TState | undefined };
