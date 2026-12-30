// Subtitles as files next to a saved video. SubRip only carries text; Advanced
// SubStation (.ass) also carries the look, which most video players follow.

/** The cues of a WebVTT file, with times as HH:MM:SS.mmm. */
export function cues(vtt) {
  const time = value => (value.split(':').length < 3 ? `00:${value}` : value);
  return vtt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map(block => {
    const lines = block.split('\n');
    const at = lines.findIndex(line => line.includes('-->'));
    const [, from, to, place] = /^\s*([\d:.]+)\s+-->\s+([\d:.]+)(.*)/.exec(lines[at] || '') || [];
    const text = lines.slice(at + 1).join('\n').trim();
    return from && text ? { from: time(from), to: time(to), text, high: Number(/\bline:(\d+(?:\.\d+)?)%/.exec(place)?.[1] ?? 100) < 50 } : null;
  }).filter(Boolean);
}

// The same choices as Koma's subtitle settings. Sizes are for a picture 1080 lines
// tall, colors are written blue, green, red, and boxes start with how clear they are.
const LOOK = {
  ccSize: { small: 42, medium: 54, large: 72, huge: 96 },
  ccFont: { sans: 'Arial', arial: 'Arial', verdana: 'Verdana', tahoma: 'Tahoma', trebuchet: 'Trebuchet MS', serif: 'Georgia', times: 'Times New Roman', mono: 'Consolas', courier: 'Courier New' },
  ccColor: { white: 'FFFFFF', yellow: '6DE6FF', cyan: 'FFE779', green: 'ADF09F', black: '111111' },
  ccBackground: { none: '', dim: '73', solid: '1F' },
  ccEdge: { none: '0,0', shadow: '0,3', outline: '3,1' },
};
const USUAL = { ccSize: 'medium', ccFont: 'sans', ccColor: 'white', ccBackground: 'dim', ccEdge: 'shadow' };
const ENTITIES = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', quot: '"', lrm: '', rlm: '' };

/** WebVTT as Advanced SubStation, looking the way `look` (ccSize, ccFont, …) says. */
export function toAss(vtt, look = {}) {
  const pick = key => (Object.hasOwn(LOOK[key], look[key] || '') ? LOOK[key][look[key]] : LOOK[key][USUAL[key]]);
  const own = look.ccFont === 'custom' && String(look.ccCustomFont || '').replace(/[\u0000-\u001f,]/g, '').trim().slice(0, 80);
  const box = pick('ccBackground');
  // Style 3 is a box, drawn in the outline's color; style 1 is an outline and a shadow.
  const style = ['Koma', own || pick('ccFont'), pick('ccSize'), `&H00${pick('ccColor')}`, '&H00FFFFFF', `&H${box || '00'}000000`, '&H40000000',
    look.ccWeight === '700' ? -1 : 0, 0, 0, 0, 100, 100, 0, 0, box ? '3,6,0' : `1,${pick('ccEdge')}`, look.ccPosition === 'top' ? 8 : 2, 60, 60, 60, 1];
  const time = value => value.replace(/^0(\d:)/, '$1').replace(/\.(\d\d)\d*$/, '.$1');
  const words = text => text
    .replace(/[{}]/g, c => (c === '{' ? '(' : ')')).replace(/\\/g, '/') // these would start a command
    .replace(/<(\/?)([ibu])(?:\.[^>]*)?>/g, (_, end, tag) => `{\\${tag}${end ? 0 : 1}}`).replace(/<\/?[a-z\d][^>]*>/gi, '')
    .replace(/&(amp|lt|gt|nbsp|quot|lrm|rlm);/g, (_, name) => ENTITIES[name]).replace(/\n/g, '\\N');
  return `\uFEFF[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ${style.join(',')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${cues(vtt).map(cue => `Dialogue: 0,${time(cue.from)},${time(cue.to)},Koma,,0,0,0,,${cue.high ? '{\\an8}' : ''}${words(cue.text)}`).join('\n')}
`;
}

/** A file made by `toAss`, for Koma's own player, which has a look of its own. */
export function assToVtt(ass) {
  const time = value => `0${value}0`;
  return `WEBVTT\n\n${[...ass.matchAll(/^Dialogue: 0,([\d:.]+),([\d:.]+),Koma,,0,0,0,,(.*)$/gm)].map(([, from, to, text]) =>
    `${time(from)} --> ${time(to)}${text.startsWith('{\\an8}') ? ' line:5%' : ''}\n${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/\{\\([ibu])([01])\}/g, (_, tag, on) => `<${on === '1' ? '' : '/'}${tag}>`).replace(/\{[^}]*\}/g, '').replace(/\\N/g, '\n')}\n`).join('\n')}`;
}
