import { readFile, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';

const svg = await readFile(new URL('../icons/icon.svg', import.meta.url));
const render = (width) => new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
for (const size of [32, 192, 512]) {
  await writeFile(new URL(`../icons/icon-${size}.png`, import.meta.url), render(size));
}
await writeFile(new URL('../apple-touch-icon.png', import.meta.url), render(180));

const sizes = [16, 32, 48];
const images = sizes.map(render);
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((png, i) => {
  const entry = 6 + i * 16;
  header[entry] = sizes[i];
  header[entry + 1] = sizes[i];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += png.length;
});
await writeFile(new URL('../favicon.ico', import.meta.url), Buffer.concat([header, ...images]));
