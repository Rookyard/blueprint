/**
 * Every color in the app. Components use the CSS variables made from these and never a raw color.
 *
 * Rules: inks are flat. No gradients, no glow, no blur, no transparency tricks to fake depth.
 * Text colors reach 4.5:1 on the surfaces they're used on (checked by themes.test.ts).
 */
import type { SkyThemeId, ThemeId } from '../../shared';

export interface Theme {
  id: ThemeId;
  name: string;
  /** One short line for the picker. */
  line: string;
  dark: boolean;
  colors: {
    /** The window itself, behind the panels. The sidebar and title bar sit on it. */
    frame: string;
    frameHover: string;
    frameActive: string;
    frameInk: string;
    frameInk2: string;
    frameLine: string;

    /** Panels: editor, graph, chat, dialogs. */
    panel: string;
    panel2: string;
    panel3: string;
    line: string;
    line2: string;
    ink: string;
    ink2: string;
    ink3: string;

    accent: string;
    accentHover: string;
    accentInk: string;
    /** Flat tint for selected rows and quiet highlights. */
    accentSoft: string;
    /** Accent as text on panels. */
    accentText: string;

    added: string;
    addedSoft: string;
    changed: string;
    changedSoft: string;
    removed: string;
    removedSoft: string;

    /** Headers of boxes in the blueprint. Text on them is `boxInk`. */
    boxFunction: string;
    boxComponent: string;
    boxHook: string;
    boxClass: string;
    boxValue: string;
    boxFile: string;
    boxInk: string;
  };
  /** Eight colors to tell agents apart. */
  agents: [string, string, string, string, string, string, string, string];
  code: {
    keyword: string;
    string: string;
    number: string;
    comment: string;
    function: string;
    type: string;
    property: string;
    operator: string;
    tag: string;
    selection: string;
    activeLine: string;
    match: string;
  };
  /** Inks for the character art. */
  sky: {
    /** From the top of the sky to the horizon. Printed as flat inks with dots in between. */
    bands: string[];
    sun: string;
    /** Where the sun or moon sits: 0 is the horizon, 1 the top. */
    sunHeight: number;
    cloud: string;
    ground: string;
    town: string;
    window: string;
    star: string | null;
  };
}

export const themes: Record<ThemeId, Theme> = {
  sunrise: {
    id: 'sunrise',
    name: 'Sunrise',
    line: 'Pink light, first coffee',
    dark: false,
    colors: {
      frame: '#F3C6BC',
      frameHover: '#EDB8AD',
      frameActive: '#FBE4DD',
      frameInk: '#43212B',
      frameInk2: '#6E3F49',
      frameLine: '#E0A89C',
      panel: '#FFFBFA',
      panel2: '#FAF0ED',
      panel3: '#F3E1DC',
      line: '#EEDCD6',
      line2: '#DDBFB7',
      ink: '#2F1A21',
      ink2: '#664850',
      ink3: '#7F6068',
      accent: '#B82E50',
      accentHover: '#A02343',
      accentInk: '#FFFFFF',
      accentSoft: '#F9DDE1',
      accentText: '#A82647',
      added: '#23704C',
      addedSoft: '#DDF0E3',
      changed: '#8A5A00',
      changedSoft: '#FBEBC8',
      removed: '#B3261E',
      removedSoft: '#FBDEDA',
      boxFunction: '#2C5F8A',
      boxComponent: '#A83A5B',
      boxHook: '#7A4A9E',
      boxClass: '#2E6B58',
      boxValue: '#8A5320',
      boxFile: '#5B4A50',
      boxInk: '#FFFFFF',
    },
    agents: ['#B82E50', '#2C5F8A', '#2E6B58', '#7A4A9E', '#9A5200', '#0F6B78', '#6B5B12', '#8A3FA0'],
    code: {
      keyword: '#A82647',
      string: '#2B6B4A',
      number: '#8F4A00',
      comment: '#866A71',
      function: '#28577F',
      type: '#6E4391',
      property: '#4E343B',
      operator: '#6E4E56',
      tag: '#A82647',
      selection: '#F6D3D3',
      activeLine: '#FCF3F0',
      match: '#FBE3A6',
    },
    sky: {
      bands: ['#8FB4D9', '#D9B8D0', '#F3B7AE', '#FBD3A6'],
      sun: '#FFF3D6',
      sunHeight: 0.2,
      cloud: '#FFE9E1',
      ground: '#7C3F56',
      town: '#4E2439',
      window: '#FFD98A',
      star: null,
    },
  },
  day: {
    id: 'day',
    name: 'Day',
    line: 'Clear sky, windows open',
    dark: false,
    colors: {
      frame: '#B4D8EF',
      frameHover: '#A3CCE7',
      frameActive: '#DCEEF9',
      frameInk: '#0F2F47',
      frameInk2: '#305069',
      frameLine: '#93BFDC',
      panel: '#FFFFFF',
      panel2: '#F2F7FB',
      panel3: '#E2EDF5',
      line: '#DAE6EF',
      line2: '#B9CFDF',
      ink: '#10222F',
      ink2: '#435A69',
      ink3: '#5C7383',
      accent: '#1257B8',
      accentHover: '#0D479A',
      accentInk: '#FFFFFF',
      accentSoft: '#DCE9FA',
      accentText: '#1150A9',
      added: '#1C7044',
      addedSoft: '#DCF1E3',
      changed: '#855900',
      changedSoft: '#FCEFC6',
      removed: '#B42318',
      removedSoft: '#FCE0DC',
      boxFunction: '#1257B8',
      boxComponent: '#B2432B',
      boxHook: '#6C47A8',
      boxClass: '#1F6C57',
      boxValue: '#80560C',
      boxFile: '#46596A',
      boxInk: '#FFFFFF',
    },
    agents: ['#1257B8', '#B2432B', '#1F6C57', '#6C47A8', '#8F5400', '#0E6A7C', '#9B2C68', '#566013'],
    code: {
      keyword: '#1150A9',
      string: '#1E6B47',
      number: '#96440B',
      comment: '#64798A',
      function: '#7A3E9A',
      type: '#0B6472',
      property: '#24394A',
      operator: '#4A6070',
      tag: '#A93C25',
      selection: '#CFE3F8',
      activeLine: '#F5F9FC',
      match: '#FBE59A',
    },
    sky: {
      bands: ['#4E9FD8', '#7DBCE6', '#A9D5EF', '#DCEFF8'],
      sun: '#FFD54A',
      sunHeight: 0.72,
      cloud: '#FFFFFF',
      ground: '#3F8A5E',
      town: '#1F4F6B',
      window: '#E9F6FD',
      star: null,
    },
  },
  sunset: {
    id: 'sunset',
    name: 'Sunset',
    line: 'Long shadows, warm brick',
    dark: true,
    colors: {
      frame: '#6E2A3C',
      frameHover: '#7E3447',
      frameActive: '#8E4054',
      frameInk: '#FFE9DF',
      frameInk2: '#EBBFB9',
      frameLine: '#8E4457',
      panel: '#271826',
      panel2: '#322031',
      panel3: '#412B3F',
      line: '#432E41',
      line2: '#64465F',
      ink: '#FBEDE7',
      ink2: '#D3B8C1',
      ink3: '#B296A4',
      accent: '#FF9A5A',
      accentHover: '#FFB07C',
      accentInk: '#2B1110',
      accentSoft: '#4E2D34',
      accentText: '#FFA66D',
      added: '#8FD19E',
      addedSoft: '#263B30',
      changed: '#F5C76B',
      changedSoft: '#46351F',
      removed: '#FF9C8F',
      removedSoft: '#4D2429',
      boxFunction: '#F2A071',
      boxComponent: '#F2899B',
      boxHook: '#C9A4E8',
      boxClass: '#8FCDB0',
      boxValue: '#EBC46C',
      boxFile: '#BFA6B2',
      boxInk: '#25121F',
    },
    agents: ['#FF9A5A', '#8FCDB0', '#F2899B', '#C9A4E8', '#EBC46C', '#8CC4E8', '#D8E08A', '#F0A6D8'],
    code: {
      keyword: '#FF9F8A',
      string: '#A8D8A8',
      number: '#F5C76B',
      comment: '#A98D9C',
      function: '#FFB982',
      type: '#D3B1F0',
      property: '#F0DAD8',
      operator: '#CDB0BB',
      tag: '#F593A5',
      selection: '#5A3950',
      activeLine: '#2E1D2D',
      match: '#5F4A20',
    },
    sky: {
      bands: ['#4A2A5A', '#A23E5C', '#E8694A', '#FFB35C'],
      sun: '#FFE08A',
      sunHeight: 0.14,
      cloud: '#F58E6A',
      ground: '#3A1830',
      town: '#1F0F20',
      window: '#FFD479',
      star: null,
    },
  },
  night: {
    id: 'night',
    name: 'Night',
    line: 'Quiet streets, one lamp on',
    dark: true,
    colors: {
      frame: '#0E1730',
      frameHover: '#18233F',
      frameActive: '#22304F',
      frameInk: '#D6E0F5',
      frameInk2: '#9DADCF',
      frameLine: '#25324F',
      panel: '#151F39',
      panel2: '#1D2946',
      panel3: '#293757',
      line: '#2A3858',
      line2: '#44557C',
      ink: '#E8EEFB',
      ink2: '#B0BEDB',
      ink3: '#8C9CBF',
      accent: '#F4C64E',
      accentHover: '#FFD66B',
      accentInk: '#1C1703',
      accentSoft: '#35382F',
      accentText: '#F4C64E',
      added: '#7FD1A0',
      addedSoft: '#1B3A3A',
      changed: '#E9C46A',
      changedSoft: '#383628',
      removed: '#FF9B93',
      removedSoft: '#42283A',
      boxFunction: '#8DB8F5',
      boxComponent: '#F5A68B',
      boxHook: '#C2A9F2',
      boxClass: '#86D0B5',
      boxValue: '#E9C46A',
      boxFile: '#A3B1CE',
      boxInk: '#0F1830',
    },
    agents: ['#F4C64E', '#8DB8F5', '#86D0B5', '#F5A68B', '#C2A9F2', '#7CCBE0', '#EE9CC2', '#C5D77E'],
    code: {
      keyword: '#8DB8F5',
      string: '#9AD9B0',
      number: '#F5B78B',
      comment: '#8393B7',
      function: '#F4D27A',
      type: '#C2A9F2',
      property: '#DCE5F7',
      operator: '#A9B8D8',
      tag: '#F5A68B',
      selection: '#33456E',
      activeLine: '#192441',
      match: '#4F4A26',
    },
    sky: {
      bands: ['#0A1128', '#101B3C', '#1A2A55', '#2C3F73'],
      sun: '#F3EBCB',
      sunHeight: 0.7,
      cloud: '#22335F',
      ground: '#0B1226',
      town: '#050A18',
      window: '#F4C64E',
      star: '#DDE6FF',
    },
  },
  cyanotype: {
    id: 'cyanotype',
    name: 'Cyanotype',
    line: 'White lines on blueprint blue',
    dark: true,
    colors: {
      frame: '#0C3B78',
      frameHover: '#164785',
      frameActive: '#215492',
      frameInk: '#EAF3FF',
      frameInk2: '#B4CFEE',
      frameLine: '#2C5E9C',
      panel: '#0F4486',
      panel2: '#184F93',
      panel3: '#255DA3',
      line: '#2F66AB',
      line2: '#5C8CC7',
      ink: '#F4F9FF',
      ink2: '#CADDF4',
      ink3: '#B1CBEA',
      accent: '#FFFFFF',
      accentHover: '#DDEBFB',
      accentInk: '#0C3B78',
      accentSoft: '#265FA6',
      accentText: '#FFFFFF',
      added: '#A6EBC4',
      addedSoft: '#1A5C82',
      changed: '#FFE08A',
      changedSoft: '#335D83',
      removed: '#FFC2BA',
      removedSoft: '#3F4B85',
      boxFunction: '#DCEBFC',
      boxComponent: '#FFD9B0',
      boxHook: '#DCD0FF',
      boxClass: '#BDEFD5',
      boxValue: '#FFE89E',
      boxFile: '#BCD2EC',
      boxInk: '#0B2F61',
    },
    agents: ['#FFE08A', '#A6EBC4', '#FFC2BA', '#DCD0FF', '#A8E4F5', '#FFD0A0', '#F5BFE0', '#D5EDA0'],
    code: {
      keyword: '#FFFFFF',
      string: '#B4EFCF',
      number: '#FFE08A',
      comment: '#A6C3E6',
      function: '#FFE4B5',
      type: '#D9CCFF',
      property: '#E4EFFC',
      operator: '#C5DAF3',
      tag: '#FFD0B8',
      selection: '#3470B8',
      activeLine: '#134A8D',
      match: '#5A6E5A',
    },
    sky: {
      bands: ['#0A356D', '#0C3B78', '#0F4486', '#15509A'],
      sun: '#EAF3FF',
      sunHeight: 0.62,
      cloud: '#2F66AB',
      ground: '#0A3266',
      town: '#EAF3FF',
      window: '#0C3B78',
      star: null,
    },
  },
  vellum: {
    id: 'vellum',
    name: 'Vellum',
    line: 'Tracing paper and a black pen',
    dark: false,
    colors: {
      frame: '#DADEDD',
      frameHover: '#CDD2D1',
      frameActive: '#EFF1F1',
      frameInk: '#1D2322',
      frameInk2: '#485150',
      frameLine: '#BFC6C5',
      panel: '#FBFCFC',
      panel2: '#F0F3F2',
      panel3: '#E2E7E6',
      line: '#DDE3E2',
      line2: '#BCC6C4',
      ink: '#151A19',
      ink2: '#4A5453',
      ink3: '#626D6B',
      accent: '#1D2322',
      accentHover: '#38403F',
      accentInk: '#FFFFFF',
      accentSoft: '#E1E6E5',
      accentText: '#1D2322',
      added: '#23704C',
      addedSoft: '#DDF0E3',
      changed: '#7D5600',
      changedSoft: '#F8ECC9',
      removed: '#B3261E',
      removedSoft: '#F9DFDC',
      boxFunction: '#2E3837',
      boxComponent: '#8F3B2C',
      boxHook: '#5D4A8C',
      boxClass: '#2A6152',
      boxValue: '#76540F',
      boxFile: '#5E6867',
      boxInk: '#FFFFFF',
    },
    agents: ['#1D5FA8', '#A33F2D', '#2A6152', '#5D4A8C', '#84500A', '#166576', '#93305F', '#58611A'],
    code: {
      keyword: '#8F3B2C',
      string: '#2A6350',
      number: '#7A4F0A',
      comment: '#69746F',
      function: '#1D4F86',
      type: '#5D4A8C',
      property: '#2B3433',
      operator: '#56605F',
      tag: '#8F3B2C',
      selection: '#D3DEDC',
      activeLine: '#F4F6F6',
      match: '#F3E2A0',
    },
    sky: {
      bands: ['#DADEDD', '#E4E8E7', '#EDF0F0', '#F6F8F8'],
      sun: '#1D2322',
      sunHeight: 0.6,
      cloud: '#C3CAC9',
      ground: '#AAB3B1',
      town: '#1D2322',
      window: '#F6F8F8',
      star: null,
    },
  },
  carbon: {
    id: 'carbon',
    name: 'Carbon',
    line: 'Plain dark, nothing to look at',
    dark: true,
    colors: {
      frame: '#121414',
      frameHover: '#1D2020',
      frameActive: '#2A2E2E',
      frameInk: '#E2E6E5',
      frameInk2: '#A4ACAB',
      frameLine: '#2A2E2E',
      panel: '#1A1D1D',
      panel2: '#232727',
      panel3: '#303535',
      line: '#2E3333',
      line2: '#4C5453',
      ink: '#ECEFEE',
      ink2: '#B7BFBD',
      ink3: '#919A98',
      accent: '#6FC3B2',
      accentHover: '#8AD4C5',
      accentInk: '#0B1A17',
      accentSoft: '#233532',
      accentText: '#7CCDBD',
      added: '#86CF9C',
      addedSoft: '#20342A',
      changed: '#E3C06B',
      changedSoft: '#38321F',
      removed: '#F59A90',
      removedSoft: '#3E2625',
      boxFunction: '#9CBFE6',
      boxComponent: '#EBA98F',
      boxHook: '#BFADE6',
      boxClass: '#8CCBB4',
      boxValue: '#E0C273',
      boxFile: '#A9B1AF',
      boxInk: '#141717',
    },
    agents: ['#6FC3B2', '#E3C06B', '#9CBFE6', '#EBA98F', '#BFADE6', '#86CF9C', '#E59BBE', '#C6D283'],
    code: {
      keyword: '#EBA98F',
      string: '#97CFA6',
      number: '#E3C06B',
      comment: '#87908E',
      function: '#9CBFE6',
      type: '#BFADE6',
      property: '#DDE2E1',
      operator: '#A9B1AF',
      tag: '#EBA98F',
      selection: '#36474A',
      activeLine: '#1F2323',
      match: '#4A4323',
    },
    sky: {
      bands: ['#0D0F0F', '#121414', '#181B1B', '#212525'],
      sun: '#B7BFBD',
      sunHeight: 0.66,
      cloud: '#2A2E2E',
      ground: '#0B0D0D',
      town: '#050606',
      window: '#6FC3B2',
      star: '#7D8684',
    },
  },
  contrast: {
    id: 'contrast',
    name: 'High contrast',
    line: 'Black, white and hard edges',
    dark: true,
    colors: {
      frame: '#000000',
      frameHover: '#1F1F1F',
      frameActive: '#333333',
      frameInk: '#FFFFFF',
      frameInk2: '#E6E6E6',
      frameLine: '#8A8A8A',
      panel: '#000000',
      panel2: '#141414',
      panel3: '#2B2B2B',
      line: '#8A8A8A',
      line2: '#FFFFFF',
      ink: '#FFFFFF',
      ink2: '#F0F0F0',
      ink3: '#D6D6D6',
      accent: '#FFE600',
      accentHover: '#FFF27A',
      accentInk: '#000000',
      accentSoft: '#333000',
      accentText: '#FFE600',
      added: '#7CFFB2',
      addedSoft: '#00331A',
      changed: '#FFE600',
      changedSoft: '#333000',
      removed: '#FFB3AB',
      removedSoft: '#4A0B06',
      boxFunction: '#FFFFFF',
      boxComponent: '#FFC9A3',
      boxHook: '#E1CCFF',
      boxClass: '#A8FFD0',
      boxValue: '#FFE600',
      boxFile: '#D6D6D6',
      boxInk: '#000000',
    },
    agents: ['#FFE600', '#7CFFB2', '#8FD0FF', '#FFB3AB', '#E1CCFF', '#FFC9A3', '#FFB0E0', '#D4FF7A'],
    code: {
      keyword: '#8FD0FF',
      string: '#7CFFB2',
      number: '#FFC9A3',
      comment: '#CFCFCF',
      function: '#FFE600',
      type: '#E1CCFF',
      property: '#FFFFFF',
      operator: '#FFFFFF',
      tag: '#FFB3AB',
      selection: '#004B87',
      activeLine: '#141414',
      match: '#5C5300',
    },
    sky: {
      bands: ['#000000', '#000000', '#000000', '#141414'],
      sun: '#FFFFFF',
      sunHeight: 0.66,
      cloud: '#555555',
      ground: '#000000',
      town: '#FFFFFF',
      window: '#000000',
      star: '#FFFFFF',
    },
  },
};

const kebab = (name: string) => name.replace(/[A-Z0-9]+/g, (m) => `-${m.toLowerCase()}`);

/** `frameInk2` becomes `--frame-ink-2`, `code.keyword` becomes `--code-keyword`. */
export function themeVariables(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(theme.colors)) vars[`--${kebab(name)}`] = value;
  for (const [name, value] of Object.entries(theme.code)) vars[`--code-${kebab(name)}`] = value;
  theme.agents.forEach((value, index) => {
    vars[`--agent-${index}`] = value;
  });
  return vars;
}

export interface DayHours {
  sunrise: string;
  day: string;
  sunset: string;
  night: string;
}
/** Which of the four skies fits a moment. The hours can be in any order around the clock. */
export function skyFor(date: Date, hours: DayHours): SkyThemeId {
  const minutes = (text: string) => {
    const [h = 0, m = 0] = text.split(':').map(Number);
    return h * 60 + m;
  };
  const now = date.getHours() * 60 + date.getMinutes();
  const starts = (['sunrise', 'day', 'sunset', 'night'] as const)
    .map((id) => ({ id, start: minutes(hours[id]) }))
    .sort((a, b) => a.start - b.start);
  const latest = starts.filter((s) => s.start <= now).at(-1) ?? starts.at(-1);
  return latest?.id ?? 'day';
}
