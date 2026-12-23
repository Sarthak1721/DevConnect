'use client';

import { createContext, useContext } from 'react';

/** What every comment in a post's thread needs to know, without passing it down each level. */
export type CommentsContextValue = {
  postId: string;
  /** The post's author: they may delete any comment on it. */
  postAuthor: string;
  /** Says something in the section's live region ("Comment posted."). */
  announce: (message: string) => void;
};

export const CommentsContext = createContext<CommentsContextValue | null>(null);

export function useCommentsContext(): CommentsContextValue {
  const value = useContext(CommentsContext);
  if (!value) throw new Error('useCommentsContext() used outside a CommentsSection');
  return value;
}
