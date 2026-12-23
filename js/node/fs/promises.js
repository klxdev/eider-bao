// node:fs/promises
import { promises } from 'node:fs';
export const { readFile, writeFile, appendFile, stat, lstat, access, readdir, mkdir, rm, unlink, rmdir, rename, copyFile, cp, realpath, symlink, chmod, mkdtemp, constants } = promises;
export default promises;
