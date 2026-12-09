// Rules-text highlighting with links to other entries (server/build side). The highlighting itself is in
// rules-core.ts, which the browser can import too (the character sheet).
import { linkify } from './links';
import { highlightRules as hlCore, highlightHtml as hlHtmlCore, type HlContext } from './rules-core';
export type { HlContext } from './rules-core';

export const highlightRules = (input?: string | null, ctx?: HlContext) => hlCore(input, ctx, linkify);
export const highlightHtml = (html?: string | null, ctx?: HlContext) => hlHtmlCore(html, ctx, linkify);
