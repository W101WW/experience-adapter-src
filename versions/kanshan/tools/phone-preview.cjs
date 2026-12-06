const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

function createPhoneServer(htmlFile) {
  const html = fs.readFileSync(htmlFile);
  return http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, {Allow:'GET, HEAD'}).end();
      return;
    }
    if (request.url.split('?')[0] !== '/') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type':'text/html; charset=utf-8',
      'Content-Length':html.length,
      'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff'
    }).end(request.method === 'HEAD' ? undefined : html);
  });
}

function localNetworkAddress() {
  const networks = Object.entries(os.networkInterfaces());
  // Prefer the Wi-Fi adapter when a laptop also has virtual/VPN adapters.
  const priority = name => /wi-?fi|wlan|wireless|无线/i.test(name) ? 0 : /vEthernet|virtual|vpn|wsl|docker|VMware/i.test(name) ? 2 : 1;
  networks.sort(([a],[b]) => priority(a) - priority(b));
  for (const [, entries] of networks) {
    const ipv4 = entries.find(entry => !entry.internal && entry.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address));
    if (ipv4) return ipv4.address;
  }
}

function startPreview() {
  const address = localNetworkAddress();
  if (!address) throw Error('请先把电脑和手机连到同一个家庭或办公 Wi-Fi，再打开这个文件。');
  const server = createPhoneServer(path.join(__dirname, '看山适配器-手机版.html'));
  server.on('error', err => {
    console.error('预览启动失败。', err.message);
    process.exitCode = 1;
  });
  server.listen(0, address, () => {
    console.log('\n电脑和手机连同一个 Wi-Fi，在手机浏览器输入下面的地址\n');
    console.log(`    http://${address}:${server.address().port}/\n`);
    console.log('关闭这个窗口即可结束分享。');
  });
}
if (require.main === module) {
  try { startPreview(); } catch (err) { console.error(err.message); process.exitCode = 1; }
}
module.exports = {createPhoneServer};
