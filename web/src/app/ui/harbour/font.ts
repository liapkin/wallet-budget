/** A 3x5 pixel font with the letters the month names need; each digit is one row's bits. */
import type { Colour, FrameBuffer } from './buffer';

const GLYPHS: Record<string, string> = {
  A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644', G: '34553', J: '11152', L: '44447', M: '57755',
  N: '65555', O: '25552', P: '65644', R: '65655', S: '34216', T: '72222', U: '55557', V: '55552', Y: '55222',
};

export function text(f: FrameBuffer, word: string, x: number, y: number, c: Colour): void {
  [...word].forEach((letter, i) => {
    [...(GLYPHS[letter] ?? '00000')].forEach((bits, row) => {
      for (let column = 0; column < 3; column++) if (Number(bits) & (4 >> column)) f.p(x + i * 4 + column, y + row, c);
    });
  });
}
