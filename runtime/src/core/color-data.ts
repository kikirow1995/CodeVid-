/** CSS named colors (CSS Color 4, all 148) and the designer palettes for CV.color. */
import type { PaletteName } from '../api';

const NAMED_PACKED =
  'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 ' +
  'black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 ' +
  'chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff ' +
  'darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 ' +
  'darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 ' +
  'darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f ' +
  'darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 ' +
  'dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ' +
  'ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 ' +
  'honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa ' +
  'lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff ' +
  'lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 ' +
  'lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 ' +
  'lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 ' +
  'mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 ' +
  'mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 ' +
  'midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 ' +
  'oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa ' +
  'palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f ' +
  'pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f ' +
  'royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee ' +
  'sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa ' +
  'springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 ' +
  'violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32';

/** name → packed 0xRRGGBB. */
export const NAMED_COLORS: ReadonlyMap<string, number> = new Map(
  NAMED_PACKED.split(' ').map((pair) => {
    const [name, hex] = pair.split(':');
    return [name, parseInt(hex, 16)] as [string, number];
  }),
);

/**
 * Designer palettes. Most hold 5–6 colors ordered roughly dark → light (or along their hue story);
 * 'gameboy' (4) and 'pico8' (16) keep their authentic hardware palettes.
 */
export const PALETTES: Readonly<Record<PaletteName, readonly string[]>> = {
  sunset: ['#0b1d3a', '#3d2c5e', '#a8456b', '#f26b5b', '#ffb36b', '#ffe3a3'],
  ocean: ['#03045e', '#023e8a', '#0077b6', '#00b4d8', '#90e0ef', '#caf0f8'],
  forest: ['#132a13', '#31572c', '#4f772d', '#90a955', '#c9d48a', '#ecf39e'],
  neon: ['#ff00a0', '#00f0ff', '#fffb00', '#7cff00', '#b200ff', '#ff5e00'],
  pastel: ['#ffadad', '#ffd6a5', '#fdffb6', '#caffbf', '#9bf6ff', '#bdb2ff'],
  mono: ['#0d0d0d', '#3a3a3a', '#6e6e6e', '#a3a3a3', '#d6d6d6', '#f5f5f5'],
  fire: ['#370617', '#9d0208', '#dc2f02', '#f48c06', '#ffba08', '#fff3b0'],
  ice: ['#0b2545', '#2a6f97', '#4fa3e0', '#8fd3fe', '#c7ecff', '#f0fbff'],
  candy: ['#ff4f9a', '#ff9ec7', '#ffd23f', '#3ee6c1', '#5ab9ff', '#a77bff'],
  earth: ['#582f0e', '#7f4f24', '#936639', '#a68a64', '#b6ad90', '#c2c5aa'],
  retro: ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51', '#f4f1de'],
  cyberpunk: ['#0d0221', '#261447', '#7a04eb', '#ff2079', '#00f0ff', '#fcee0c'],
  vapor: ['#ff71ce', '#01cdfe', '#05ffa1', '#b967ff', '#fffb96'],
  noir: ['#0a0a0a', '#1f1f1f', '#4a4a4a', '#bfbfbf', '#f2f2f2', '#c1121f'],
  autumn: ['#3d1c02', '#7a2e0b', '#c1440e', '#e48b2a', '#f2c14e', '#8a9a5b'],
  spring: ['#57cc99', '#80ed99', '#c7f9cc', '#fff1a8', '#ffb3c6', '#ffd6e8'],
  galaxy: ['#0b0c2a', '#2e1a47', '#5a2a82', '#9d4edd', '#e0aaff', '#7ae7ff'],
  desert: ['#5c3d2e', '#b85c38', '#e09f3e', '#f2cc8f', '#f4f1de', '#81b29a'],
  jungle: ['#052e16', '#14532d', '#15803d', '#4ade80', '#facc15', '#f97316'],
  royal: ['#1b1035', '#3c1a78', '#6930c3', '#8b1e3f', '#c9a227', '#f2e3b3'],
  gameboy: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  pico8: [
    '#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8',
    '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa',
  ],
};
