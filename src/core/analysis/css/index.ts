import type { Language } from '../language';

export const css: Language = {
  id: 'css',
  title: 'CSS',
  endings: ['css'],
  // Made smaller by a tool, or copied in from a library.
  made: {
    path: /\.min\.css$|(^|\/)(bootstrap|normalize|font-?awesome|bulma|foundation|materialize|swiper)([-.]v?\d[\d.]*|[-.](grid|reboot|utilities|bundle))*\.css$/i,
  },
  comments: { block: ['/*', '*/'] },
};
