// Edits the clips of record.mjs into one film; each scene dissolves in over the seconds SCENES gives it.
//   node scripts/tour/join.mjs <clips dir> <film.mp4> [scene,scene]
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { SCENES } from './story.mjs';

const [dir, film, some] = process.argv.slice(2);
const names = some?.split(',') ?? Object.keys(SCENES);
const clip = (n) => join(dir, `${n}.mp4`);
const seconds = (n) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', clip(n)]));

let filter = names.map((_, i) => `[${i}]settb=1/60,setpts=N[c${i}]`).join(';'), last = 'c0', length = seconds(names[0]);
for (let i = 1; i < names.length; i++) {
  const over = SCENES[names[i]], own = seconds(names[i]);
  if (own <= over) throw new Error(`${names[i]} is shorter than its dissolve`);
  filter += `;[${last}][c${i}]xfade=transition=fade:duration=${over}:offset=${(length - over).toFixed(4)}[x${i}]`;
  last = `x${i}`;
  length += own - over;
}
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...names.flatMap((n) => ['-i', clip(n)]), '-filter_complex', filter, '-map', `[${last}]`,
  '-r', '60', '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', film], { stdio: 'inherit' });
console.log(`${film}: ${length.toFixed(1)} s`);
