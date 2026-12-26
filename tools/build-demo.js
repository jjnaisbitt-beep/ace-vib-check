// Copies demo-plant.svg into demo.js (between the SVG markers) so the sample works offline and from file://.
// Run from anywhere: node tools/build-demo.js
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'app', 'demo'), js = path.join(dir, 'demo.js');
const svg = fs.readFileSync(path.join(dir, 'demo-plant.svg'), 'utf8');
const src = fs.readFileSync(js, 'utf8');
const out = src.replace(/\/\*SVG\*\/[\s\S]*?\/\*END SVG\*\//, () => '/*SVG*/' + JSON.stringify(svg) + '/*END SVG*/');
fs.writeFileSync(js, out);
console.log('demo.js updated,', svg.length, 'characters of drawing');
