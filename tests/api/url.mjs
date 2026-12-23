const parts = (u) => [u.href, u.origin, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash].join(' | ');
for (const [url, base] of [
  ['http://example.org'], ['HTTPS://User:Pa%20ss@EXAMPLE.org:443/a/../b/./c?q=1#f'], ['../x?y', 'http://h/a/b/c'], ['//other/p', 'https://h/a'],
  ['?only', 'http://h/a/b?old#h'], ['#h', 'http://h/a?q'], ['file:///a/b c'], ['mailto:a@b.c'], ['data:text/plain,hi there'], ['http://[::1]:80/'],
  ['http://münchen.de/ä?ö#ü'], ['http://a.b/?'], ['http://a.b/#'], ['http://1.2.3/'], ['ws://h:80/x'], ['blob:https://h/uuid'], ['x:/a'], ['http://a/\\b\\c'],
  ['nope'], ['http://'], ['http://a b/'], ['http://a:99999/'], ['', 'http://h/'], ['/x', 'mailto:a'],
]) {
  try { console.log(parts(new URL(url, base))); } catch (e) { console.log(url, e.name, e.message, e.code); }
}
const set = (start, key, value) => { const u = new URL(start); u[key] = value; console.log(key, JSON.stringify(value), u.href); };
const start = 'https://u:p@h.org:8080/a/b?q=1#f';
for (const [key, value] of [
  ['host', 'x.y'], ['host', 'x.y:90'], ['host', ''], ['hostname', 'z'], ['hostname', 'z:1'], ['port', ''], ['port', '443'], ['port', '12ab'], ['port', 'ab'],
  ['pathname', 'p q'], ['pathname', '/x/../y?z#'], ['pathname', ''], ['search', ''], ['search', '?'], ['search', 'a=ä b'], ['hash', ''], ['hash', '#x y'], ['hash', 'n'],
  ['username', ''], ['username', 'é:'], ['password', ''], ['password', '@'], ['protocol', 'http'], ['protocol', 'http:'], ['protocol', 'foo'], ['href', 'http://new/'],
]) set(start, key, value);
set('mailto:a@b', 'pathname', 'x'); set('mailto:a@b', 'host', 'x'); set('file:///a', 'port', '1');

const u = new URL('http://h/?a=1&b=2&a=3&c&%zz=%C3%A9+x'), p = u.searchParams;
console.log([...p], p.getAll('a'), p.get('none'), p.has('c'), p.has('a', '3'), p.size, String(p));
p.append('new', "!'()~* &=ä"); p.set('a', 'one'); p.delete('b'); console.log(u.href);
u.search = '?z=1&y=2&z=0'; p.sort(); console.log(String(p), u.search); p.delete('z', '1'); p.delete('y'); p.delete('z'); console.log(u.href);
console.log(String(new URLSearchParams({ a: 1, b: 'x y' })), String(new URLSearchParams([['a', 'b'], ['a', 'c']])), String(new URLSearchParams('?q=%F0%9F%92%B3&bad=%E9')), URL.canParse('x'), URL.canParse('x', 'http://a'), URL.parse('x'));
console.log(JSON.stringify({ u }), Object.prototype.toString.call(u), Object.keys(u), new URLSearchParams('a=1'));
import { fileURLToPath, pathToFileURL } from 'node:url';
console.log(fileURLToPath('file:///a%20b/%C3%A9'), pathToFileURL('/a b/#c?%').href, pathToFileURL('/d/').href);
try { fileURLToPath('http://a'); } catch (e) { console.log(e.name, e.code); }
