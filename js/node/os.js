// node:os, for Linux.
const { readFileSync } = require('fs');
const read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const memory = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(read('/proc/meminfo'))?.[1] ?? 0) * 1024;
const signals = {
  SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6, SIGBUS: 7, SIGFPE: 8, SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12, SIGPIPE: 13,
  SIGALRM: 14, SIGTERM: 15, SIGCHLD: 17, SIGCONT: 18, SIGSTOP: 19, SIGTSTP: 20, SIGTTIN: 21, SIGTTOU: 22, SIGWINCH: 28,
};
const cpus = () => {
  const models = [...read('/proc/cpuinfo').matchAll(/^model name\s*:\s*(.*)$/gm)], speeds = [...read('/proc/cpuinfo').matchAll(/^cpu MHz\s*:\s*(\d+)/gm)];
  return [...read('/proc/stat').matchAll(/^cpu\d+ (\d+) (\d+) (\d+) (\d+) \d+ (\d+)/gm)].map(([, user, nice, sys, idle, irq], i) => ({
    model: models[i]?.[1] ?? 'unknown', speed: Number(speeds[i]?.[1] ?? 0),
    times: { user: user * 10, nice: nice * 10, sys: sys * 10, idle: idle * 10, irq: irq * 10 },
  }));
};
const homedir = () => process.env.HOME || userInfo().homedir;
const userInfo = () => {
  const uid = Number(/^Uid:\s+(\d+)/m.exec(read('/proc/self/status'))?.[1] ?? 0);
  const entry = read('/etc/passwd').split('\n').map((line) => line.split(':')).find((parts) => Number(parts[2]) === uid && parts.length > 6);
  return { uid, gid: Number(entry?.[3] ?? uid), username: entry?.[0] ?? process.env.USER ?? String(uid), homedir: entry?.[5] ?? process.env.HOME ?? '/', shell: entry?.[6] ?? null };
};
module.exports = {
  EOL: '\n', devNull: '/dev/null', constants: { signals, errno: {}, priority: {} },
  platform: () => 'linux', type: () => 'Linux', arch: () => process.arch, machine: () => ({ x64: 'x86_64', arm64: 'aarch64' })[process.arch], endianness: () => 'LE',
  release: () => read('/proc/sys/kernel/osrelease').trim(), version: () => read('/proc/sys/kernel/version').trim(), hostname: () => read('/proc/sys/kernel/hostname').trim(),
  uptime: () => Number(read('/proc/uptime').split(' ')[0]), loadavg: () => read('/proc/loadavg').split(' ').slice(0, 3).map(Number),
  totalmem: () => memory('MemTotal'), freemem: () => memory('MemAvailable'), availableParallelism: () => cpus().length || 1, cpus,
  tmpdir: () => (process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp').replace(/(?!^)\/$/, ''), homedir, userInfo, networkInterfaces: () => ({}),
};
