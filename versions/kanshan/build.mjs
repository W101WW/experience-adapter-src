import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const base = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const pages = args.includes('--pages');
const out = path.resolve(args.find(arg => arg !== '--pages') || path.join(base, 'dist'));
const desktop = pages ? 'desktop.html' : '看山适配器.html';
const mobile = pages ? 'mobile.html' : '看山适配器-手机版.html';
const read = name => fs.readFileSync(path.join(base, name), 'utf8').replace(/\r\n/g, '\n');
const copy = (name, to) => fs.copyFileSync(path.join(base, name), to);
const write = (name, text) => fs.writeFileSync(path.join(out, name), text);
const withPhoneBreakpoint = css => `@media (max-width: 700px), (hover: none) and (pointer: coarse) and (max-height: 500px) and (max-width: 1000px) {\n${css}\n}`;
const core = ['upstream/types.js', 'upstream/judge.js', 'plan.mjs', 'engine.mjs', 'contrasts.mjs', 'icons.mjs', 'profile.mjs', 'guide.mjs'];
const mascot = ['idle-still.png', 'working-still.png', 'wave-still.png', 'working.webp', 'wave.webp'];
const pictureFiles = [...mascot, 'terrain.png', 'hills.png', 'dusk.png', 'sunset.png', 'lake.png', 'night.png'];
const pictures = Object.fromEntries(pictureFiles.map(name => {
  const data = fs.readFileSync(path.join(base, 'assets', name));
  return [name, `data:image/${path.extname(name).slice(1)};base64,${data.toString('base64')}`];
}));

// These source modules use named declarations and single-line imports. The offline
// editions inline them so even a file opened directly needs no network requests.
function bundle(modules) {
  const js = modules.map(name => read(name)
    .replace(/^import .*?;\r?\n/gm, '')
    .replace(/^export (?=(?:function|const|class|let) )/gm, '')).join('\n');
  return `(()=>{'use strict';\n${js}\n})();`;
}
const snapshotData = JSON.parse(read('catalog.json'));
const inlineApp = bundle([...core, 'data.mjs', 'catalog.mjs', 'navigation.mjs', 'account.mjs', 'page.mjs'])
  .replace('/* __SNAPSHOT__ */', () => `const snapshot=${JSON.stringify(snapshotData)};`)
  .replace('/* __ASSETS__ */', () => `const ASSETS=${JSON.stringify(pictures)};`)
  .replace(/<\/script/gi, '<\\/script');
const wideStyles = [read('page.css'), read('guide.css'), read('navigation.css'), read('square.css')].join('\n');
const phoneStyles = [read('guide-phone.css'), read('phone.css'), read('square-phone.css')].join('\n');
const template = read('template.html');
fs.mkdirSync(out, {recursive:true});
for (const [edition, name] of [['responsive', desktop], ['phone', mobile]]) {
  const css = wideStyles + '\n' + (edition === 'phone' ? phoneStyles + '\n' + read('phone-preview.css') : withPhoneBreakpoint(phoneStyles));
  write(name, template.replace('__EDITION__', edition).replace('/*__STYLE__*/', () => css).replace('/*__APP__*/', () => inlineApp));
}
write('index.html', read('portal.html')
  .replace('__DESKTOP__', desktop).replace('__MOBILE__', mobile)
  .replace('__QUESTION_COUNT__', String(snapshotData.questions.length))
  .replace('__ANSWER_COUNT__', String(snapshotData.questions.reduce((n, q) => n + q.answers.length, 0)))
  .replace('__MASCOT__', pictures['wave-still.png']));
if (pages) {
  write('.nojekyll', '');
  console.log('已生成看山适配器统一入口和双端演示。', out);
} else {
  writeOfflineExtras();
}

function writeOfflineExtras() {
  copy('README.md', path.join(out, '使用说明.md'));
  copy('演示路线.md', path.join(out, '演示路线.md'));
  copy('tools/phone-preview.cmd', path.join(out, '手机上打开.cmd'));
  copy('tools/phone-preview.cjs', path.join(out, 'phone-preview.cjs'));
  const ext = path.join(out, 'zhihu-extension');
  fs.mkdirSync(path.join(ext, 'assets'), {recursive:true});
  for (const name of [...mascot, 'icon16.png', 'icon48.png', 'icon128.png']) copy('assets/'+name, path.join(ext, 'assets', name));
  for (const name of ['manifest.json', 'README.md', 'popup.html']) copy('extension/'+name, path.join(ext, name));
  const extensionStyles = read('guide.css') + '\n' + withPhoneBreakpoint(read('guide-phone.css'));
  write('zhihu-extension/content.js', bundle([...core, 'extension/signals.mjs', 'extension/content.mjs'])
    .replace('/* __GUIDE_CSS__ */', () => `const GUIDE_CSS=${JSON.stringify(extensionStyles)};`));
  write('zhihu-extension/popup.js', bundle(['upstream/types.js','upstream/judge.js','plan.mjs','engine.mjs','extension/signals.mjs','extension/popup.mjs']));
  console.log('已生成看山适配器统一入口、双端离线演示和网页插件。', out);
}
