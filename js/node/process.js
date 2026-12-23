// node:process
const { process } = globalThis;
export const { argv, argv0, env, execPath, pid, platform, arch, version, versions, stdout, stderr, cwd, uptime, hrtime, memoryUsage, nextTick } = process;
export const exit = (code) => process.exit(code);
export default process;
