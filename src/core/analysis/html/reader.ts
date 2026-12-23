import type { LanguageReader } from '../readers';
import { parseWeb, startPages } from '../web';

export const reader: LanguageReader = { parse: parseWeb, start: startPages };
