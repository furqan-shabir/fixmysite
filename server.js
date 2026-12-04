'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');

const PORT = process.env.PORT || 3000;
const INDEX = path.join(__dirname, 'public', 'index.html');
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10000;

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' || lower === '::' ||
      lower.startsWith('fe8') || lower.startsWith('fe9') ||
      lower.startsWith('fea') || lower.startsWith('feb') ||
      lower.startsWith('fc') || lower.startsWith('fd') ||
      lower.startsWith('::ffff:127.') || lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.')
    );
  }
  return true;
}

async function assertPublicHost(hostname) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('That address cannot be audited');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('That address cannot be audited');
    return;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error('That address cannot be audited');
  }
}

function fetchOnce(url) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, {
      headers: {
        'User-Agent': 'FixMySiteAudit/1.0 (+https://getfixmysite.com)',
        Accept: 'text/html,application/xhtml+xml',
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size <= MAX_BYTES) chunks.push(chunk);
        if (size > MAX_BYTES) req.destroy();
      });
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Website took too long to respond')));
    req.on('error', reject);
  });
}

async function fetchPage(startUrl) {
  let url = startUrl;
  for (let hop = 0; hop <= 5; hop++) {
    await assertPublicHost(url.hostname);
    const started = Date.now();
    const res = await fetchOnce(url);
    const responseMs = Date.now() - started;
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      url = new URL(res.headers.location, url);
      if (!['http:', 'https:'].includes(url.protocol)) break;
      continue;
    }
    return { url, status: res.status, html: res.body, responseMs, headers: res.headers };
  }
  throw new Error('Too many redirects');
}

function textBetween(html, regex) {
  const m = html.match(regex);
  return m ? m[1].replace(/<[^>]*>/g, '').trim() : '';
}

function auditHtml(page) {
  const { url, status, html, responseMs } = page;
  const title = textBetween(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDesc = (html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i) || [])[1] || '';
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  const images = html.match(/<img\b[^>]*>/gi) || [];
  const imagesWithAlt = images.filter((tag) => /\balt=["'][^"']+["']/i.test(tag)).length;
  const links = html.match(/<a\b[^>]*href=/gi) || [];
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  const hasCta = /(book|order|buy|contact|call|shop|get started|sign up)/i.test(html);
  const hasContact = /(mailto:|tel:|whatsapp|contact)/i.test(html);
  const hasLang = /<html[^>]+lang=/i.test(html);

  const checks = [
    { name: 'HTTPS secure', passed: url.protocol === 'https:', weight: 10, detail: url.protocol.replace(':', '').toUpperCase(), suggestion: 'Add an SSL certificate.' },
    { name: 'Website reachable', passed: status >= 200 && status < 400, weight: 10, detail: 'HTTP ' + status, suggestion: 'Check hosting and uptime.' },
    { name: 'Fast response', passed: responseMs < 2000, weight: 10, detail: responseMs + ' ms', suggestion: 'Compress images and reduce heavy scripts.' },
    { name: 'Page title', passed: title.length >= 10 && title.length <= 70, weight: 10, detail: title ? title.slice(0, 80) : 'Missing', suggestion: 'Add a clear title of 10-70 characters.' },
    { name: 'Meta description', passed: metaDesc.length >= 50 && metaDesc.length <= 170, weight: 10, detail: metaDesc ? metaDesc.length + ' characters' : 'Missing', suggestion: 'Add a meta description of 50-170 characters.' },
    { name: 'Main heading (H1)', passed: h1Count === 1, weight: 10, detail: h1Count + ' found', suggestion: 'Use exactly one clear H1 heading.' },
    { name: 'Mobile layout', passed: hasViewport, weight: 10, detail: hasViewport ? 'Viewport set' : 'No viewport', suggestion: 'Add a responsive viewport meta tag.' },
    { name: 'Image alt text', passed: images.length === 0 || imagesWithAlt / images.length >= 0.8, weight: 10, detail: imagesWithAlt + '/' + images.length + ' images', suggestion: 'Add descriptive alt text to images.' },
    { name: 'Internal links', passed: links.length >= 3, weight: 5, detail: links.length + ' links', suggestion: 'Link your main pages clearly.' },
    { name: 'Clear action button', passed: hasCta, weight: 5, detail: hasCta ? 'Found' : 'Not found', suggestion: 'Add a clear Book / Order / Contact button.' },
    { name: 'Contact visible', passed: hasContact, weight: 5, detail: hasContact ? 'Found' : 'Not found', suggestion: 'Show email, phone or contact link clearly.' },
    { name: 'Language declared', passed: hasLang, weight: 5, detail: hasLang ? 'Found' : 'Missing', suggestion: 'Add a lang attribute to the html tag.' },
  ];

  const score = checks.reduce((sum, c) => sum + (c.passed ? c.weight : 0), 0);
  const color = score < 50 ? 'red' : score <= 65 ? 'yellow' : 'green';
  return { score, color, checks };
}

async function handleAudit(req, res) {
  let raw = '';
  req.on('data', (chunk) => {
    raw += chunk;
    if (raw.length > 10000) req.destroy();
  });
  req.on('end', async () => {
    try {
      const input = JSON.parse(raw || '{}').url;
      if (!input || typeof input !== 'string') {
        return sendJson(res, 400, { error: 'Please enter a website URL' });
      }
      const url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : 'https://' + input.trim());
      if (!['http:', 'https:'].includes(url.protocol)) {
        return sendJson(res, 400, { error: 'Only http and https websites can be audited' });
      }
      const page = await fetchPage(url);
      const result = auditHtml(page);
      sendJson(res, 200, {
        url: page.url.href,
        hostname: page.url.hostname,
        status: page.status,
        responseMs: page.responseMs,
        ...result,
      });
    } catch (err) {
      sendJson(res, 502, { error: err.message || 'Could not check this website' });
    }
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, { status: 'ok', service: 'fixmysite' });
  }
  if (req.method === 'POST' && url.pathname === '/api/audit') {
    return handleAudit(req, res);
  }
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    fs.readFile(INDEX, (err, data) => {
      if (err) return sendJson(res, 500, { error: 'Site file missing' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      res.end(data);
    });
    return;
  }
  if (req.method === 'GET' && url.pathname.startsWith('/portfolio/')) {
    const file = path.basename(url.pathname);
    if (!/^[a-z0-9-]+\.jpg$/.test(file)) return sendJson(res, 404, { error: 'Not found' });
    fs.readFile(path.join(__dirname, 'public', 'portfolio', file), (err, data) => {
      if (err) return sendJson(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      res.end(data);
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('User-agent: *\nAllow: /\n');
  }
  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log('FixMySite listening on port ' + PORT);
});
