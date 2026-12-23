/** What Apple's macros look like to the grammar. Every letter stays where it is. */
import { blank, withoutCpp } from '../c/ready';
import { behind, hide } from '../cpp/ready';

const MARKS =
  /\b(?:NS|CF|CG|UI|API|OS|DISPATCH)_(?:ASSUME_NONNULL_(?:BEGIN|END)|HEADER_AUDIT_\w+|(?:SWIFT|REFINED|FORMAT|DESIGNATED|REQUIRES|RETURNS|UNAVAILABLE|AVAILABLE|DEPRECATED|CLASS_AVAILABLE|EXTENSION|NOESCAPE|WARN|SWIFT_UI|APPEARANCE|UNAVAILABLE_BEGIN|EXTERN_CLASS)\w*)\b|\bIBOutlet(?:Collection)?\b|\bIBInspectable\b|\bIB_DESIGNABLE\b|\b(?:FOUNDATION|UIKIT|APPKIT)_EXPORT\b|\b[A-Z_]*(?:API_(?:UN)?AVAILABLE|_DEPRECATED|DEPRECATED_\w+|_UNAVAILABLE|_EXPORT)\b/g;
/** `typedef NS_ENUM(NSInteger, Mood) {` is `enum Mood {`. */
const ENUM =
  /\btypedef[ \t]+(?:NS|CF)_(?:ENUM|OPTIONS|CLOSED_ENUM|ERROR_ENUM)[ \t]*\(([^(),\n]*),[ \t]*(\w+)[ \t]*\)/g;

export function ready(text: string): string {
  const plain = withoutCpp(text).replace(ENUM, (all, _, name: string) => {
    const at = all.lastIndexOf(name);
    return `enum${blank(all.slice(4, at))}${name}${blank(all.slice(at + name.length))}`;
  });
  const pieces: Array<[number, number]> = [];
  for (const match of plain.matchAll(MARKS)) {
    let to = match.index + match[0].length;
    if (/^[ \t]*#/.test(plain.slice(plain.lastIndexOf('\n', match.index) + 1, match.index))) continue;
    const list = /^[ \t]*\(/.exec(plain.slice(to, to + 20))?.[0].length;
    if (list) to = behind(plain, to + list - 1) ?? to;
    pieces.push([match.index, to]);
  }
  return hide(plain, pieces);
}
