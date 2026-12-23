import {
  Anchor,
  BracketsCurly,
  Browser,
  Cube,
  Equals,
  FileCode,
  FolderSimple,
  Function as FunctionIcon,
  type Icon,
  PaintBrush,
  Stack,
} from '@phosphor-icons/react';
import type { BoxKind } from './model/scene';

const ICONS: Record<BoxKind, Icon> = {
  function: FunctionIcon,
  method: FunctionIcon,
  component: Browser,
  hook: Anchor,
  class: Cube,
  type: BracketsCurly,
  value: Equals,
  style: PaintBrush,
  file: FileCode,
  folder: FolderSimple,
  area: Stack,
};
export const kindIcon = (kind: BoxKind): Icon => ICONS[kind];
