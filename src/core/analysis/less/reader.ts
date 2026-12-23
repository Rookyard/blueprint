import type { LanguageReader } from '../readers';
import { parseWeb, startSheets } from '../web';

export const reader: LanguageReader = { parse: parseWeb, start: startSheets('less') };
