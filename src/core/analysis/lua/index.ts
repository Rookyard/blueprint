import type { Language } from '../language';

export const lua: Language = {
  id: 'lua',
  title: 'Lua',
  endings: ['lua', 'luau'],
  // Packages from LuaRocks, Wally and pesde.
  made: {
    path: /(^|\/)(_Index|lua_modules|\.luarocks|roblox_packages|luau_packages)\/|(^|\/)(Dev|Server)?Packages\/[^/]+\.luau?$/,
  },
  tests: /[._](spec|test)\.luau?$/,
  setup: /(^|\/)(conf|rocks)\.lua$/,
  joiner: '.',
  comments: { line: '--', block: ['--[[', ']]'] },
};
