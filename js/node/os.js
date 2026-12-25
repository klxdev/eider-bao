// node:os, for Linux.
const { readFileSync } = require('fs');
const { check } = globalThis.__bao_internal;
const read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const memory = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(read('/proc/meminfo'))?.[1] ?? 0) * 1024;
const signals = Object.freeze({
  __proto__: null, SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6, SIGIOT: 6, SIGBUS: 7, SIGFPE: 8, SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12, SIGPIPE: 13,
  SIGALRM: 14, SIGTERM: 15, SIGCHLD: 17, SIGSTKFLT: 16, SIGCONT: 18, SIGSTOP: 19, SIGTSTP: 20, SIGTTIN: 21, SIGTTOU: 22, SIGURG: 23, SIGXCPU: 24, SIGXFSZ: 25,
  SIGVTALRM: 26, SIGPROF: 27, SIGWINCH: 28, SIGIO: 29, SIGPOLL: 29, SIGPWR: 30, SIGSYS: 31,
});
const errno = Object.freeze({
  __proto__: null, E2BIG: 7, EACCES: 13, EADDRINUSE: 98, EADDRNOTAVAIL: 99, EAFNOSUPPORT: 97, EAGAIN: 11, EALREADY: 114, EBADF: 9, EBADMSG: 74,
  EBUSY: 16, ECANCELED: 125, ECHILD: 10, ECONNABORTED: 103, ECONNREFUSED: 111, ECONNRESET: 104, EDEADLK: 35, EDESTADDRREQ: 89, EDOM: 33,
  EDQUOT: 122, EEXIST: 17, EFAULT: 14, EFBIG: 27, EHOSTUNREACH: 113, EIDRM: 43, EILSEQ: 84, EINPROGRESS: 115, EINTR: 4,
  EINVAL: 22, EIO: 5, EISCONN: 106, EISDIR: 21, ELOOP: 40, EMFILE: 24, EMLINK: 31, EMSGSIZE: 90, EMULTIHOP: 72,
  ENAMETOOLONG: 36, ENETDOWN: 100, ENETRESET: 102, ENETUNREACH: 101, ENFILE: 23, ENOBUFS: 105, ENODATA: 61, ENODEV: 19, ENOENT: 2,
  ENOEXEC: 8, ENOLCK: 37, ENOLINK: 67, ENOMEM: 12, ENOMSG: 42, ENOPROTOOPT: 92, ENOSPC: 28, ENOSR: 63, ENOSTR: 60,
  ENOSYS: 38, ENOTCONN: 107, ENOTDIR: 20, ENOTEMPTY: 39, ENOTSOCK: 88, ENOTSUP: 95, ENOTTY: 25, ENXIO: 6, EOPNOTSUPP: 95,
  EOVERFLOW: 75, EPERM: 1, EPIPE: 32, EPROTO: 71, EPROTONOSUPPORT: 93, EPROTOTYPE: 91, ERANGE: 34, EROFS: 30, ESPIPE: 29,
  ESRCH: 3, ESTALE: 116, ETIME: 62, ETIMEDOUT: 110, ETXTBSY: 26, EWOULDBLOCK: 11, EXDEV: 18,
});
const priority = Object.freeze({ __proto__: null, PRIORITY_LOW: 19, PRIORITY_BELOW_NORMAL: 10, PRIORITY_NORMAL: 0, PRIORITY_ABOVE_NORMAL: -7, PRIORITY_HIGH: -14, PRIORITY_HIGHEST: -20 });
const cpus = () => {
  const models = [...read('/proc/cpuinfo').matchAll(/^model name\s*:\s*(.*)$/gm)], speeds = [...read('/proc/cpuinfo').matchAll(/^cpu MHz\s*:\s*(\d+)/gm)];
  return [...read('/proc/stat').matchAll(/^cpu\d+ (\d+) (\d+) (\d+) (\d+) \d+ (\d+)/gm)].map(([, user, nice, sys, idle, irq], i) => ({
    model: models[i]?.[1] ?? 'unknown', speed: Number(speeds[i]?.[1] ?? 0),
    times: { user: user * 10, nice: nice * 10, sys: sys * 10, idle: idle * 10, irq: irq * 10 },
  }));
};
const networkInterfaces = () => {
  const all = {}, text = __bao_udp(15, 0);
  if (typeof text === 'number') return all;
  for (const line of new TextDecoder().decode(text).split('\n').slice(0, -1)) {
    const [name, address, netmask, mac, internal, scope] = line.split(' '), six = address.includes(':');
    // The ones at the start of the mask, over all of its bytes.
    const bits = six ? netmask.split('::')[0].split(':').reduce((n, group) => n + (group ? Number.parseInt(group, 16).toString(2).replaceAll('0', '').length : 0), 0)
      : netmask.split('.').reduce((n, part) => n + Number(part).toString(2).replaceAll('0', '').length, 0);
    (all[name] ??= []).push({ address, netmask, family: six ? 'IPv6' : 'IPv4', mac, internal: internal === '1', cidr: `${address}/${bits}`, ...(six && { scopeid: Number(scope) }) });
  }
  return all;
};
const homedir = () => process.env.HOME || userInfo().homedir;
const userInfo = (options) => {
  const text = options?.encoding === 'buffer' ? (value) => (value === null ? null : Buffer.from(value)) : (value) => value;
  const uid = Number(/^Uid:\s+(\d+)/m.exec(read('/proc/self/status'))?.[1] ?? 0);
  const entry = read('/etc/passwd').split('\n').map((line) => line.split(':')).find((parts) => Number(parts[2]) === uid && parts.length > 6);
  return { uid, gid: Number(entry?.[3] ?? uid), username: text(entry?.[0] ?? process.env.USER ?? String(uid)), homedir: text(entry?.[5] ?? process.env.HOME ?? '/'), shell: text(entry?.[6] ?? null) };
};
const PRIORITY = 54; // host/files.cpp
const prioritize = (syscall, pid, value) => {
  try { return Number(new TextDecoder().decode(__bao_file(PRIORITY, '', value === undefined ? `${pid}` : `${pid} ${value}`))); } catch (error) {
    const text = /process/i.test(error.message) ? 'no such process' : 'permission denied', code = text === 'permission denied' ? 'EACCES' : 'ESRCH';
    const wrong = check.make(Error, 'ERR_SYSTEM_ERROR', `A system error occurred: ${syscall} returned ${code} (${text})`);
    wrong.name = 'SystemError';
    throw Object.assign(wrong, { info: { errno: -errno[code], code, message: text, syscall }, errno: -errno[code], syscall });
  }
};
const getPriority = (pid = 0) => prioritize('uv_os_getpriority', check.int32(pid, 'pid'));
const setPriority = (pid, value) => {
  if (value === undefined) [pid, value] = [0, pid];
  check.int32(pid, 'pid');
  prioritize('uv_os_setpriority', pid, check.int32(value, 'priority', -20, 19));
};
module.exports = {
  constants: Object.freeze({ __proto__: null, UV_UDP_REUSEADDR: 4, dlopen: { __proto__: null, RTLD_LAZY: 1, RTLD_NOW: 2, RTLD_GLOBAL: 256, RTLD_LOCAL: 0, RTLD_DEEPBIND: 8 }, signals, errno, priority }), getPriority, setPriority,
  platform: () => 'linux', type: () => 'Linux', arch: () => process.arch, machine: () => ({ x64: 'x86_64', arm64: 'aarch64' })[process.arch], endianness: () => 'LE',
  release: () => read('/proc/sys/kernel/osrelease').trim(), version: () => read('/proc/sys/kernel/version').trim(), hostname: () => read('/proc/sys/kernel/hostname').trim(),
  uptime: () => Number(read('/proc/uptime').split(' ')[0]), loadavg: () => read('/proc/loadavg').split(' ').slice(0, 3).map(Number),
  totalmem: () => memory('MemTotal'), freemem: () => memory('MemAvailable'), availableParallelism: () => cpus().length || 1, cpus,
  tmpdir: () => (process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp').replace(/(?!^)\/$/, ''), homedir, userInfo, networkInterfaces,
};
for (const [name, value] of [['EOL', '\n'], ['devNull', '/dev/null'], ['constants', module.exports.constants]]) Object.defineProperty(module.exports, name, { value, enumerable: true, configurable: true, writable: false });
// `${os.hostname}` is the name, too.
for (const name of ['arch', 'availableParallelism', 'endianness', 'freemem', 'homedir', 'hostname', 'machine', 'platform', 'release', 'tmpdir', 'totalmem', 'type', 'uptime', 'version']) {
  Object.defineProperty(module.exports[name], Symbol.toPrimitive, { value: () => module.exports[name](), configurable: true });
}
