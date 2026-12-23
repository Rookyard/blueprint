/**
 * Which kind of an enum a value is, for LLDBs that keep only half of the number that says so.
 *
 * `None` in an `Option<String>` is written as a capacity no text can have: the highest bit, and nothing
 * else. Apple's LLDB cuts that number to 32 bits, so it's called 0, and an empty text, whose capacity is
 * 0, looks like it. Rust's own printer then shows the wrong kind. This one looks at what lies there:
 * where a capacity is kept, 0 is a capacity, and the kinds begin at the highest bit.
 */
export const WHICH_KIND = `
import lldb_providers as _p
def _keeps_room(value, address, depth):
    if depth > 9 or not value.IsValid():
        return False
    if "NoHighBit" in (value.GetType().GetName() or "") and value.GetLoadAddress() == address:
        return True
    return any(
        _keeps_room(value.GetChildAtIndex(i).GetNonSyntheticValue(), address, depth + 1)
        for i in range(min(value.GetNumChildren(), 12))
    )
def _kind(self, all_variants):
    variants = [all_variants.GetChildAtIndex(i) for i in range(all_variants.GetNumChildren())]
    member = _p.ClangEncodedEnumProvider.DISCRIMINANT_MEMBER_NAME
    other, named = 0, {}
    said = None
    for i, variant in enumerate(variants):
        discr = variant.GetChildMemberWithName(member)
        if discr.IsValid():
            said = discr
            named[variant.GetName()] = i
        else:
            other = i
    if said is None:
        return other
    number = said.GetValueAsUnsigned()
    exact = named.get("$variant$%d" % number)
    if said.GetByteSize() == 8 and (number >> 63 or exact is not None and number < 1 << 32):
        inner = variants[other].GetChildMemberWithName("value").GetNonSyntheticValue()
        if _keeps_room(inner, said.GetLoadAddress(), 0):
            if not number >> 63:
                return other
            return exact if exact is not None else named.get("$variant$%d" % (number & 0xFFFFFFFF), other)
    return exact if exact is not None else other
_p.ClangEncodedEnumProvider._getCurrentVariantIndex = _kind
`;
