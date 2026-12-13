// Keeps Aria's web tools on the public internet: no localhost, no private networks, no other
// containers on the same Docker network (they are reachable by bare names like "sv-app-x").
const dns = require('dns').promises;
const net = require('net');

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    const m = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return privateIp(m[1]);
    return /^(fc|fd|fe[89ab]|ff)/.test(x) || x.startsWith('64:ff9b:') || x.startsWith('2001:db8:');
  }
  return true;
}

const cache = new Map(); // host -> {ok, at}
async function hostAllowed(host) {
  if (process.env.BROWSER_ALLOW_LOCAL === '1') return true; // tests only
  host = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (net.isIP(host)) return !privateIp(host);
  // Bare names ("sv-app-x", "localhost") and internal suffixes are never public sites.
  if (!host.includes('.') || /\.(internal|local|localhost|lan|home|corp|intranet)$/.test(host)) return false;
  const c = cache.get(host); if (c && Date.now() - c.at < 60e3) return c.ok;
  let ok = false;
  try { const addrs = await dns.lookup(host, { all: true, verbatim: true }); ok = addrs.length > 0 && addrs.every(a => !privateIp(a.address)); } catch (e) { ok = false; }
  cache.set(host, { ok, at: Date.now() }); if (cache.size > 2000) cache.clear();
  return ok;
}

async function urlAllowed(u) {
  let x; try { x = new URL(u); } catch (e) { return false; }
  if (x.protocol === 'data:' || x.protocol === 'blob:' || x.protocol === 'about:') return true;
  if (x.protocol !== 'http:' && x.protocol !== 'https:') return false;
  return hostAllowed(x.hostname);
}

module.exports = { privateIp, hostAllowed, urlAllowed };
