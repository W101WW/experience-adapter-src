/**
 * 打包部署工程。
 *
 * 用 Node 内置能力写最小 ZIP（store + deflate），不引外部依赖，
 * 也不依赖系统有 zip 命令（这台机器上就没有）。
 *
 * 用法：node scripts/pack_deploy.js
 * 产出：deploy.zip + 控制台输出 MD5（创建部署任务需要）
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'dist-deploy');
const OUT = path.join(ROOT, 'deploy.zip');

// generator.js 是 server.js 的 require 依赖，漏掉会导致部署后直接启动失败。
const FILES = ['index.html', 'package.json', 'server.js', 'generator.js'];

/**
 * 依赖完整性检查：扫 server.js 的本地 require，确认每个都在打包清单里。
 * 加这一步的原因：上一版把生成逻辑从 server.js 拆成 generator.js 之后，
 * 清单忘了同步，打出来的包解开就是启动失败。这种错不该靠人记。
 */
function checkLocalRequires() {
  const missing = [];
  for (const name of FILES.filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(SRC, name), 'utf8');
    for (const m of src.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
      const dep = m[1].replace(/^\.\//, '');
      const candidates = [dep, `${dep}.js`];
      if (!candidates.some((c) => FILES.includes(c))) {
        missing.push(`${name} 依赖 ${m[1]}，但不在打包清单里`);
      }
    }
  }
  if (missing.length) {
    console.error('打包清单不完整，部署后会启动失败：');
    missing.forEach((x) => console.error(`  - ${x}`));
    process.exit(1);
  }
}
checkLocalRequires();

// CRC32
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }

const locals = [];
const centrals = [];
let offset = 0;

for (const name of FILES) {
  const full = path.join(SRC, name);
  if (!fs.existsSync(full)) {
    console.error(`缺少文件：dist-deploy/${name}`);
    process.exit(1);
  }
  const raw = fs.readFileSync(full);
  const deflated = zlib.deflateRawSync(raw, { level: 9 });
  const useDeflate = deflated.length < raw.length;
  const data = useDeflate ? deflated : raw;
  const method = useDeflate ? 8 : 0;
  const nameBuf = Buffer.from(name, 'utf8');
  const crc = crc32(raw);

  const localHeader = Buffer.concat([
    u32(0x04034b50), u16(20), u16(0), u16(method),
    u16(0), u16(0),                          // 时间、日期（置零，不影响解压）
    u32(crc), u32(data.length), u32(raw.length),
    u16(nameBuf.length), u16(0),
    nameBuf,
  ]);
  locals.push(localHeader, data);

  centrals.push(Buffer.concat([
    u32(0x02014b50), u16(20), u16(20), u16(0), u16(method),
    u16(0), u16(0),
    u32(crc), u32(data.length), u32(raw.length),
    u16(nameBuf.length), u16(0), u16(0),
    u16(0), u16(0), u32(0),
    u32(offset),
    nameBuf,
  ]));

  offset += localHeader.length + data.length;
}

const centralBuf = Buffer.concat(centrals);
const eocd = Buffer.concat([
  u32(0x06054b50), u16(0), u16(0),
  u16(FILES.length), u16(FILES.length),
  u32(centralBuf.length), u32(offset), u16(0),
]);

const zip = Buffer.concat([...locals, centralBuf, eocd]);
fs.writeFileSync(OUT, zip);

const md5 = crypto.createHash('md5').update(zip).digest('hex');
console.log(JSON.stringify({
  ok: true,
  file: 'deploy.zip',
  sizeKB: Math.round(zip.length / 1024),
  md5,
  entries: FILES.map((f) => ({
    name: f,
    bytes: fs.statSync(path.join(SRC, f)).size,
  })),
}, null, 2));
