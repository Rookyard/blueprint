/** Reads boxes the way the app does, for tests. */
import { GraphService } from '../../../core/analysis/service';
import { Emitter } from '../../../core/emitter';
import { MemoryFolder } from '../../../core/platform/memory';
import type { SymbolNode } from '../../../shared';

const reader = new GraphService(new MemoryFolder('test', {}), async () => [], new Emitter());
export const readBoxes = (path: string, text: string): Promise<SymbolNode[]> => reader.parseText(path, text);
