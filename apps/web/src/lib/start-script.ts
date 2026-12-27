import { SESSION_HINT_COOKIE_NAME } from '@devconnect/shared';
import { THEME_KEY } from './theme';

/**
 * Runs in <head>, before anything is painted (docs/adr/0038): the chosen theme, and whether somebody is
 * probably signed in. The pages are the same HTML for everyone, so only the browser can know either.
 *
 * It is a <script>'s child text in app/layout.tsx, so it must not contain <, > or & (tested): React would have to
 * escape them. Plain old JavaScript, because nothing compiles it for old browsers.
 */
export const START_SCRIPT = [
  'var d=document,h=d.documentElement;',
  // Reading the storage throws where it is forbidden.
  `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')h.dataset.theme=t}catch(e){}`,
  `if(d.cookie.split('; ').indexOf('${SESSION_HINT_COOKIE_NAME}=1')!==-1)h.dataset.session='in'`,
].join('');
