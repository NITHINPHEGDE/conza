const fs = require('fs');
const { PNG } = require('pngjs');

const img = PNG.sync.read(fs.readFileSync('reference.png'));
const { width: W, height: H, data } = img;
if (W !== 672 || H !== 1532) throw new Error('reference.png must be 672 x 1532');

const erase = (x, y) => {
  if (x >= 0 && y >= 0 && x < W && y < H) data.fill(255, (y * W + x) * 4, (y * W + x) * 4 + 4);
};

// Erase a rectangle (r = corner radius)
const box = (x1, y1, x2, y2, r = 0) => {
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      const dx = Math.max(x1 + r - x, 0, x - (x2 - r));
      const dy = Math.max(y1 + r - y, 0, y - (y2 - r));
      if (dx * dx + dy * dy <= r * r) erase(x, y);
    }
  }
};

// Text and system icons
[[40,25,130,60], [515,25,655,60], [44,128,150,236], [155,150,372,228], [46,290,345,355],
 [46,478,175,511], [46,642,235,675], [46,806,242,839], [46,970,168,1003],
 [145,1425,527,1466], [210,1503,462,1524]].forEach((b) => box(...b));
// Inputs, location note, button
[522, 686, 850, 1014].forEach((top) => box(49, top, 622, top + 88, 44));
box(49, 1138, 623, 1259, 18);
box(47, 1299, 625, 1402, 52);

// Headline line 2 and underline: erase only strong gold, keeping the sketch behind
const gold = [];
for (let y = 362; y < 448; y++) {
  for (let x = 46; x < 515; x++) {
    if (data[(y * W + x) * 4 + 2] < 110) gold.push([x, y]);
  }
}
gold.forEach(([x, y]) => {
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) erase(x + i, y + j);
});

// Turn the white background transparent
for (let i = 0; i < data.length; i += 4) {
  const a = 255 - Math.min(data[i], data[i + 1], data[i + 2]);
  for (let c = 0; c < 3; c++) {
    data[i + c] = a > 8 ? Math.max(0, 255 - Math.floor(((255 - data[i + c]) * 255) / a)) : 0;
  }
  data[i + 3] = a > 8 ? a : 0;
}

fs.writeFileSync('signup_art.png', PNG.sync.write(img, { colorType: 6 }));
console.log('Created signup_art.png');
