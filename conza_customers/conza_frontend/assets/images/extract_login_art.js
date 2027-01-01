const fs = require('fs');
const { PNG } = require('pngjs');

const img = PNG.sync.read(fs.readFileSync('login_reference.png'));
const { width: W, height: H, data } = img;
if (W !== 767) throw new Error('login_reference.png must be 767 px wide');

// Logo tile with rounded corners, copied before anything is erased
const logo = new PNG({ width: 102, height: 102 });
PNG.bitblt(img, logo, 43, 147, 102, 102, 0, 0);
for (let y = 0; y < 102; y++) {
  for (let x = 0; x < 102; x++) {
    const dx = Math.max(24 - x, 0, x - 77);
    const dy = Math.max(24 - y, 0, y - 77);
    if (dx * dx + dy * dy > 576) logo.data[(y * 102 + x) * 4 + 3] = 0;
  }
}
fs.writeFileSync('login_logo.png', PNG.sync.write(logo));

const start = (300 * W + 20) * 4;
const BG = Buffer.from(data.subarray(start, start + 4));

// Erase a UI element (r = corner radius)
const box = (x1, y1, x2, y2, r = 0) => {
  for (let y = y1; y <= Math.min(y2, H - 1); y++) {
    for (let x = x1; x <= x2; x++) {
      const dx = Math.max(x1 + r - x, 0, x - (x2 - r));
      const dy = Math.max(y1 + r - y, 0, y - (y2 - r));
      if (dx * dx + dy * dy <= r * r) data.set(BG, (y * W + x) * 4);
    }
  }
};

[[40,20,140,70], [605,25,750,65], [40,144,148,252], [160,165,355,240], [40,318,348,377],
 [40,392,230,473], [40,488,340,558], [40,610,215,636], [40,764,150,790], [525,904,728,934],
 [200,1125,566,1155], [245,1276,522,1290]].forEach((b) => box(...b));
box(38, 644, 729, 740, 46);
box(38, 798, 729, 896, 46);
box(30, 976, 738, 1106, 60);

fs.writeFileSync('login_art.png', PNG.sync.write(img));
console.log('Created login_art.png and login_logo.png');
