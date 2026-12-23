/**
 * Every color in the app. Components use the CSS variables made from these and never a raw color.
 *
 * Rules: inks are flat. No gradients, no glow, no blur, no transparency tricks to fake depth.
 * Text colors reach 4.5:1 on the surfaces they're used on (checked by themes.test.ts).
 */
import type { ThemeId } from '../../shared';
import { contrast, mix } from './color';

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

    /**
     * Headers of boxes in the blueprint. Text on them is `boxInk`. They're too bright to be text
     * themselves: for an icon or a word in a kind's color, use `--box-function-text` and friends.
     */
    boxFunction: string;
    boxComponent: string;
    boxHook: string;
    boxClass: string;
    boxValue: string;
    boxFile: string;
    boxInk: string;
  };
  /**
   * Eight colors to tell agents apart, and never the accent. Each place keeps its family in every
   * theme (coral, blue, green, violet, amber, teal, pink, lime), so an agent stays "the coral one".
   * Light and deep take turns, which is what keeps neighbours apart for color blind eyes.
   */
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
      frame: '#F7CDC0',
      frameHover: '#F0BCAE',
      frameActive: '#FEEAE3',
      frameInk: '#40202E',
      frameInk2: '#6C3C4A',
      frameLine: '#E6AFA1',
      panel: '#FFFCFB',
      panel2: '#FBF3F0',
      panel3: '#F5E5E0',
      line: '#F1E1DC',
      line2: '#DFC2BB',
      ink: '#2C1A24',
      ink2: '#634753',
      ink3: '#7A5E6A',
      accent: '#92296A',
      accentHover: '#7A1F58',
      accentInk: '#FFFFFF',
      accentSoft: '#F8DEEB',
      accentText: '#8C2766',
      added: '#1F7048',
      addedSoft: '#DCF1E2',
      changed: '#875700',
      changedSoft: '#FCECC8',
      removed: '#B3261E',
      removedSoft: '#FCE0DB',
      boxFunction: '#8DB7EA',
      boxComponent: '#FF978C',
      boxHook: '#CDA8EC',
      boxClass: '#86CDA4',
      boxValue: '#FBC562',
      boxFile: '#DAC6C3',
      boxInk: '#2C1A24',
    },
    agents: ['#E2543F', '#27549B', '#2B9A68', '#72358F', '#C47A00', '#125C66', '#DE4F92', '#4A5310'],
    code: {
      keyword: '#92296A',
      string: '#23694A',
      number: '#945000',
      comment: '#7F646F',
      function: '#24588F',
      type: '#6A429A',
      property: '#46303C',
      operator: '#6B4E5B',
      tag: '#B03A2A',
      selection: '#F6D3E1',
      activeLine: '#FDF5F2',
      match: '#FBE19A',
    },
    sky: {
      bands: ['#8BB0DA', '#D3B5D6', '#F4B5B2', '#FDD3A4'],
      sun: '#FFF3D6',
      sunHeight: 0.2,
      cloud: '#FFEDE6',
      ground: '#7C3F5C',
      town: '#4A2240',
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
      frame: '#B1D9F2',
      frameHover: '#9FCCEA',
      frameActive: '#DDF0FB',
      frameInk: '#0F2F47',
      frameInk2: '#2F5069',
      frameLine: '#8FC0DF',
      panel: '#FFFFFF',
      panel2: '#F2F7FB',
      panel3: '#E2EDF5',
      line: '#DCE8F0',
      line2: '#B7CEDE',
      ink: '#10222F',
      ink2: '#435A69',
      ink3: '#5A7180',
      accent: '#1257B8',
      accentHover: '#0D479A',
      accentInk: '#FFFFFF',
      accentSoft: '#DAE8FB',
      accentText: '#1150A9',
      added: '#1C7044',
      addedSoft: '#DCF1E3',
      changed: '#855900',
      changedSoft: '#FCEFC6',
      removed: '#B42318',
      removedSoft: '#FCE0DC',
      boxFunction: '#62B4EC',
      boxComponent: '#FF8C75',
      boxHook: '#B99EF5',
      boxClass: '#68CB9D',
      boxValue: '#F8C636',
      boxFile: '#B5C6D3',
      boxInk: '#10222F',
    },
    agents: ['#E5533C', '#2B3F8C', '#23996A', '#7A2E8C', '#C27C00', '#0B5A66', '#DD4F95', '#4A5310'],
    code: {
      keyword: '#1150A9',
      string: '#1B6B45',
      number: '#96440B',
      comment: '#5F7484',
      function: '#7A3A9E',
      type: '#0A6271',
      property: '#24394A',
      operator: '#4A6070',
      tag: '#B03A24',
      selection: '#CBE2F9',
      activeLine: '#F4F9FD',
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
    line: 'Long shadows, warm windows',
    dark: true,
    colors: {
      frame: '#772A49',
      frameHover: '#883657',
      frameActive: '#994464',
      frameInk: '#FFEBE2',
      frameInk2: '#F9D6D3',
      frameLine: '#94466A',
      panel: '#251627',
      panel2: '#301E32',
      panel3: '#402A42',
      line: '#402B42',
      line2: '#694A67',
      ink: '#FBEDEA',
      ink2: '#D4BBC8',
      ink3: '#B196A8',
      accent: '#FFB45E',
      accentHover: '#FFC683',
      accentInk: '#2B1410',
      accentSoft: '#54304A',
      accentText: '#FFB969',
      added: '#8FD3A2',
      addedSoft: '#213A34',
      changed: '#F6CB72',
      changedSoft: '#503632',
      removed: '#FF9D94',
      removedSoft: '#531F33',
      boxFunction: '#FF9671',
      boxComponent: '#F285A6',
      boxHook: '#BE9FF0',
      boxClass: '#86CDB2',
      boxValue: '#FFD37C',
      boxFile: '#EBCDC6',
      boxInk: '#25121F',
    },
    agents: ['#FF7F6A', '#7FB2F0', '#3F9F6C', '#CBA6F5', '#E08A1E', '#8ADCD8', '#D9609B', '#DDE38C'],
    code: {
      keyword: '#FF9B8C',
      string: '#A6DAAE',
      number: '#FFCB78',
      comment: '#AA8EA2',
      function: '#FFBE82',
      type: '#CFB0F5',
      property: '#F2DDE0',
      operator: '#CFB3C2',
      tag: '#F48FB0',
      selection: '#5C3560',
      activeLine: '#2D1B2F',
      match: '#664A1E',
    },
    sky: {
      bands: ['#4A2A5E', '#A33E62', '#EA6B4C', '#FFB45E'],
      sun: '#FFE08A',
      sunHeight: 0.14,
      cloud: '#F58E6A',
      ground: '#3A1833',
      town: '#1F0F22',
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
      frame: '#1B2A5B',
      frameHover: '#263769',
      frameActive: '#34477F',
      frameInk: '#E1E9FC',
      frameInk2: '#B4C2E4',
      frameLine: '#33457A',
      panel: '#101930',
      panel2: '#18233F',
      panel3: '#243052',
      line: '#232F50',
      line2: '#455685',
      ink: '#E9EEFB',
      ink2: '#B4C0DD',
      ink3: '#8B9ABF',
      accent: '#F6C94F',
      accentHover: '#FFDA78',
      accentInk: '#1C1703',
      accentSoft: '#2C3B6C',
      accentText: '#F8CF62',
      added: '#82D4A4',
      addedSoft: '#133534',
      changed: '#F0C96C',
      changedSoft: '#37334A',
      removed: '#FF9F97',
      removedSoft: '#44203A',
      boxFunction: '#84B5FA',
      boxComponent: '#FF9F88',
      boxHook: '#BEA4F7',
      boxClass: '#7DD1AF',
      boxValue: '#F5C75F',
      boxFile: '#A6B4D3',
      boxInk: '#0F1830',
    },
    agents: ['#FF8468', '#5A86F2', '#5CC593', '#C0A0FA', '#D98A1C', '#7FDDE4', '#E0629F', '#D3E283'],
    code: {
      keyword: '#8DBAFA',
      string: '#98DCB2',
      number: '#FFB592',
      comment: '#7F8FB5',
      function: '#F6D47C',
      type: '#C4ACF8',
      property: '#DDE6F9',
      operator: '#A9B8DA',
      tag: '#FFA38C',
      selection: '#2B3D70',
      activeLine: '#151F3A',
      match: '#54491F',
    },
    sky: {
      bands: ['#0A1128', '#101B3C', '#1B2A5B', '#2E4279'],
      sun: '#F3EBCB',
      sunHeight: 0.7,
      cloud: '#24366A',
      ground: '#0B1226',
      town: '#050A18',
      window: '#F6C94F',
      star: '#DDE6FF',
    },
  },
  cyanotype: {
    id: 'cyanotype',
    name: 'Cyanotype',
    line: 'White lines on blueprint blue',
    dark: true,
    colors: {
      frame: '#0B3872',
      frameHover: '#154580',
      frameActive: '#225592',
      frameInk: '#EAF3FF',
      frameInk2: '#B6D1F0',
      frameLine: '#2C5E9C',
      panel: '#0F4486',
      panel2: '#184F93',
      panel3: '#255DA3',
      line: '#2D65AA',
      line2: '#6494CF',
      ink: '#F4F9FF',
      ink2: '#CADDF4',
      ink3: '#B1CBEA',
      accent: '#FFFFFF',
      accentHover: '#DDEBFB',
      accentInk: '#0C3B78',
      accentSoft: '#265FA6',
      accentText: '#FFFFFF',
      added: '#A6EBC4',
      addedSoft: '#165B7C',
      changed: '#FFE08A',
      changedSoft: '#3F5F8E',
      removed: '#FFC4BC',
      removedSoft: '#4B4787',
      boxFunction: '#E6F1FE',
      boxComponent: '#FFC398',
      boxHook: '#D3C4FF',
      boxClass: '#ACEBCB',
      boxValue: '#FFE68F',
      boxFile: '#A3C1E6',
      boxInk: '#0B2F61',
    },
    agents: ['#FFA48F', '#7FB0F8', '#84E3AF', '#D9C8FF', '#F0B24A', '#A5ECF2', '#FF9CCB', '#E4F09A'],
    code: {
      keyword: '#FFFFFF',
      string: '#B4EFCF',
      number: '#FFE08A',
      comment: '#A6C3E6',
      function: '#FFE0AE',
      type: '#D9CCFF',
      property: '#E4EFFC',
      operator: '#C5DAF3',
      tag: '#FFCDB6',
      selection: '#2A62A7',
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
      frame: '#D8DEDF',
      frameHover: '#C9D1D2',
      frameActive: '#F0F3F3',
      frameInk: '#1A2123',
      frameInk2: '#465154',
      frameLine: '#BBC5C7',
      panel: '#FBFCFC',
      panel2: '#F1F4F4',
      panel3: '#E3E8E9',
      line: '#E0E6E7',
      line2: '#BAC5C7',
      ink: '#13191B',
      ink2: '#495457',
      ink3: '#606C6F',
      accent: '#1A2123',
      accentHover: '#364144',
      accentInk: '#FFFFFF',
      accentSoft: '#DCE4E6',
      accentText: '#1A2123',
      added: '#1F6E4A',
      addedSoft: '#DDF0E3',
      changed: '#7D5600',
      changedSoft: '#F8ECC9',
      removed: '#B3261E',
      removedSoft: '#F9DFDC',
      boxFunction: '#2A62A6',
      boxComponent: '#B53549',
      boxHook: '#6B4AA3',
      boxClass: '#26704F',
      boxValue: '#806000',
      boxFile: '#5C686B',
      boxInk: '#FFFFFF',
    },
    agents: ['#DE5A46', '#2C4C93', '#2B9668', '#6B3A8E', '#BB7800', '#155B66', '#D24D8D', '#4F5410'],
    code: {
      keyword: '#A02E42',
      string: '#23674A',
      number: '#7C5300',
      comment: '#667275',
      function: '#1F5595',
      type: '#63459A',
      property: '#283235',
      operator: '#556063',
      tag: '#A02E42',
      selection: '#CFDCE0',
      activeLine: '#F4F7F7',
      match: '#F5E398',
    },
    sky: {
      bands: ['#D8DEDF', '#E3E8E9', '#EDF1F1', '#F6F8F8'],
      sun: '#1A2123',
      sunHeight: 0.6,
      cloud: '#C1CACC',
      ground: '#A8B3B5',
      town: '#1A2123',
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
      frame: '#0F1111',
      frameHover: '#1D2020',
      frameActive: '#2C3131',
      frameInk: '#E4E8E7',
      frameInk2: '#A7AFAE',
      frameLine: '#2C3131',
      panel: '#1A1D1D',
      panel2: '#232727',
      panel3: '#303535',
      line: '#2D3232',
      line2: '#525A59',
      ink: '#ECEFEE',
      ink2: '#B9C1BF',
      ink3: '#919A98',
      accent: '#70C7B6',
      accentHover: '#8CD7C9',
      accentInk: '#0B1A17',
      accentSoft: '#2A3F3C',
      accentText: '#7FD0C0',
      added: '#8BD19B',
      addedSoft: '#1F3528',
      changed: '#E5C36F',
      changedSoft: '#3B3428',
      removed: '#F79C92',
      removedSoft: '#402625',
      boxFunction: '#92BDEB',
      boxComponent: '#F0A28C',
      boxHook: '#BBA6EA',
      boxClass: '#93CB8E',
      boxValue: '#E6C46C',
      boxFile: '#A9B2B0',
      boxInk: '#141717',
    },
    agents: ['#F08068', '#7FAEF0', '#4FA873', '#BFA3EE', '#CF8A2A', '#8FDCE6', '#D4659A', '#D3DC86'],
    code: {
      keyword: '#F0A28C',
      string: '#9AD3A4',
      number: '#E6C46C',
      comment: '#868F8D',
      function: '#98C1EC',
      type: '#BFABEA',
      property: '#DDE2E1',
      operator: '#A9B1AF',
      tag: '#F0A28C',
      selection: '#314447',
      activeLine: '#1F2323',
      match: '#4D4522',
    },
    sky: {
      bands: ['#0B0D0D', '#111313', '#181B1B', '#212525'],
      sun: '#B9C1BF',
      sunHeight: 0.66,
      cloud: '#2A2E2E',
      ground: '#0B0D0D',
      town: '#040505',
      window: '#70C7B6',
      star: '#7D8684',
    },
  },
  contrast: {
    id: 'contrast',
    name: 'High contrast',
    line: 'Black, white and hard edges',
    dark: true,
    colors: {
      frame: '#262626',
      frameHover: '#3D3D3D',
      frameActive: '#5A5A5A',
      frameInk: '#FFFFFF',
      frameInk2: '#F0F0F0',
      frameLine: '#9A9A9A',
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
      accentSoft: '#3D3700',
      accentText: '#FFE600',
      added: '#7CFFB2',
      addedSoft: '#00331A',
      changed: '#FFE600',
      changedSoft: '#333000',
      removed: '#FFB3AB',
      removedSoft: '#4A0B06',
      boxFunction: '#8FD0FF',
      boxComponent: '#FFB38A',
      boxHook: '#D9C0FF',
      boxClass: '#8CFFC0',
      boxValue: '#FFE600',
      boxFile: '#D6D6D6',
      boxInk: '#000000',
    },
    agents: ['#FF8A70', '#A6D8FF', '#4CD98A', '#DCC4FF', '#FFA62B', '#8CF5FF', '#FF7FC0', '#D8FF7A'],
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
      activeLine: '#1A1A1A',
      match: '#5C5300',
    },
    sky: {
      bands: ['#000000', '#000000', '#000000', '#1F1F1F'],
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

const BOX_KINDS = ['boxFunction', 'boxComponent', 'boxHook', 'boxClass', 'boxValue', 'boxFile'] as const;
/** The same hue, darker or lighter, until it's clear on every one of these backgrounds. */
function clearOn(color: string, backgrounds: string[], dark: boolean, ratio: number): string {
  const end = dark ? '#FFFFFF' : '#000000';
  for (let share = 0; share < 1; share += 0.04) {
    const next = mix(color, end, share);
    if (backgrounds.every((b) => contrast(next, b) >= ratio)) return next;
  }
  return end;
}

/**
 * `frameInk2` becomes `--frame-ink-2`, `code.keyword` becomes `--code-keyword`.
 *
 * Some colors are worked out here, so no theme can get them wrong. `--box-hook-text` is the color of
 * a kind as text on a panel. Names that end in `-frame` are for the sidebar and title bar: base.css
 * puts them in place of the usual ones inside `.on-frame`, so the same mark is clear in both places.
 */
export function themeVariables(theme: Theme): Record<string, string> {
  const { colors: c } = theme;
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(c)) vars[`--${kebab(name)}`] = value;
  for (const [name, value] of Object.entries(theme.code)) vars[`--code-${kebab(name)}`] = value;
  const frames = [c.frame, c.frameHover, c.frameActive];
  for (const kind of BOX_KINDS) {
    vars[`--${kebab(kind)}-text`] = clearOn(c[kind], [c.panel, c.panel2], theme.dark, 4.5);
    vars[`--${kebab(kind)}-frame`] = clearOn(c[kind], frames, theme.dark, 3);
  }
  for (const name of ['added', 'changed', 'removed', 'accentText'] as const) {
    vars[`--${kebab(name)}-frame`] = clearOn(c[name], frames, theme.dark, 4.5);
  }
  theme.agents.forEach((value, index) => {
    vars[`--agent-${index}`] = value;
    vars[`--agent-${index}-frame`] = clearOn(value, frames, theme.dark, 3);
    // Half of the agents have a dark color in the light themes, so one ink can't sit on all of them.
    const inks = [c.boxInk, c.panel, '#FFFFFF'];
    vars[`--agent-${index}-ink`] = inks.find((ink) => contrast(ink, value) >= 4.5) ?? '#000000';
  });
  return vars;
}

const shade = (share: number, color = 'CanvasText') => `color-mix(in srgb, Canvas ${100 - share}%, ${color})`;
/**
 * The same variables in the colors of a Windows contrast theme. The person picked those because they
 * need them, so ours step aside. Quiet surfaces are a mix of their own background and text.
 */
export function windowsContrast(): Record<string, string> {
  const vars: Record<string, string> = {};
  // Text and lines, unless said otherwise.
  for (const name of Object.keys(themeVariables(themes.contrast))) vars[name] = 'CanvasText';
  const say = (color: string, names: string[]) => {
    for (const name of names) vars[`--${name}`] = color;
  };
  say('Canvas', ['frame', 'panel', ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `agent-${i}-ink`)]);
  say(shade(8), ['panel-2', 'code-active-line']);
  say(shade(16), ['frame-hover', 'panel-3', 'added-soft', 'changed-soft', 'removed-soft']);
  say(shade(28), ['frame-active', 'accent-soft']);
  say(shade(55), ['line']);
  say(shade(35, 'Highlight'), ['code-selection', 'code-match']);
  say('Highlight', ['accent', 'accent-hover']);
  say('HighlightText', ['accent-ink']);
  say('LinkText', ['accent-text', 'code-keyword', 'code-tag']);
  // Boxes and agents are CanvasText here like everything else, so the words on them are cut out of it.
  // ButtonFace is nearly always the same as Canvas, which made boxes on the small map disappear.
  say('Canvas', ['box-ink']);
  say(
    'Canvas',
    themes.contrast.agents.map((_, index) => `agent-${index}-ink`),
  );
  return vars;
}
