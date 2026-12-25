// The lines that were typed before, the newest one first. node:readline has them in memory only,
// node:repl keeps them in a file too. One of several lines is there as one, from its last to its first.
const { check } = globalThis.__bao_internal;
const turned = (line, from, to) => line.split(from).toReversed().join(to);

class History {
  #reader; #path; #lines; #most; #unique; #at = -1;
  #file = null; #timer = null; #writing = false; #again = false; #flushing = false;
  constructor(reader, { history, size, removeHistoryDuplicates, filePath } = {}) {
    if (history !== undefined) check.array(history, 'history');
    if (size !== undefined) check.number(size, 'size', 0);
    this.#reader = reader;
    this.#path = typeof filePath === 'string' ? filePath.trim() : filePath;
    this.#unique = !!removeHistoryDuplicates;
    this.#most = size ?? reader.historySize ?? 30;
    this.#lines = history ?? [];
  }
  get size() { return this.#most; }
  get isFlushing() { return this.#flushing; }
  get history() { return this.#lines; }
  set history(lines) { this.#lines = lines; }
  get index() { return this.#at; }
  set index(at) { this.#at = at; }

  // Takes the line that was typed and answers what is to run. `several`: it has several lines.
  // One that failed and was changed takes the place of the failed one.
  addHistory(several, failed) {
    const { line } = this.#reader;
    if (!line.trim() || this.#most === 0) return line;
    if ((several && this.#at === -1) || failed) this.#lines.shift();
    const kept = turned(line, '\n', '\r');
    if (this.#lines[0] !== kept) {
      if (this.#unique) { const same = this.#lines.indexOf(kept); if (same >= 0) this.#lines.splice(same, 1); }
      this.#lines.unshift(kept);
      if (this.#lines.length > this.#most) this.#lines.pop();
    }
    this.#at = -1;
    const result = several ? turned(this.#lines[0], '\r', '\r') : this.#lines[0];
    this.#reader.emit('history', this.#lines); // who listens may take it out again, a password say
    return result;
  }

  canNavigateToNext() { return this.#at > -1 && this.#lines.length > 0; }
  canNavigateToPrevious() { return this.#lines.length !== this.#at && this.#lines.length > 0; }
  // The next one that starts with `search`, going `step`.
  #go(step, search) {
    let at = this.#at + step;
    while (at >= 0 && at < this.#lines.length && (!this.#lines[at].startsWith(search) || this.#reader.line === this.#lines[at])) at += step;
    this.#at = at;
    return at < 0 || at === this.#lines.length ? search : turned(this.#lines[at], '\r', '\n');
  }
  navigateToNext(search) { return this.canNavigateToNext() ? this.#go(-1, search || '') : null; }
  navigateToPrevious(search) { return this.canNavigateToPrevious() ? this.#go(1, search || '') : null; }

  // ---- The file
  #tell(text) { this.#reader._writeToOutput(text); this.#reader._refreshLine(); }
  // Without a file, the first look for an earlier line says how to get one.
  #without() {
    const reader = this.#reader, before = reader._historyPrev;
    reader._historyPrev = () => {
      if (!this.#lines.length) this.#tell('\nPersistent history support disabled. Set the NODE_REPL_HISTORY environment\nvariable to a valid, user-writable path to enable.\n');
      reader._historyPrev = before;
      return reader._historyPrev();
    };
  }
  initialize(ready) {
    if (!this.#path && this.#path !== '') {
      try { this.#path = require('path').join(require('os').homedir(), '.node_repl_history'); } catch {
        this.#tell('\nError: Could not get the home directory.\nREPL session history will not be persisted.\n');
      }
    }
    if (!this.#path) { this.#without(); return ready(null, this.#reader); }
    this.#reader.pause();
    this.#open(ready).catch(async () => {
      await this.closeHandle();
      this.#tell('\nError: Could not open history file.\nREPL session history will not be persisted.\n');
      this.#without();
      this.#reader.resume();
      ready(null, this.#reader);
    });
  }
  async #open(ready) {
    const fs = require('fs/promises'), reader = this.#reader;
    await (await fs.open(this.#path, 'a+', 0o600)).close();
    const text = await fs.readFile(this.#path, 'utf8');
    this.#lines.push(...(text ? text.split(/\r?\n+/, this.#most) : []));
    this.#lines.splice(this.#most);
    this.#file = await fs.open(this.#path, 'r+');
    try { await this.#file.truncate(0); } catch (error) { if (error.code !== 'EINVAL') throw error; } // /dev/null, say
    const changed = () => this.#changed(), left = async () => {
      if (this.#flushing) return void reader.once('flushHistory', left);
      reader.off('line', changed);
      await this.closeHandle();
    };
    reader.on('line', changed);
    reader.once('exit', left);
    reader.once('flushHistory', () => { if (!reader.closed) { reader.resume(); ready(null, reader); } });
    await this.#flush();
  }
  // Text that is pasted comes as many lines; they are written once.
  #changed() {
    this.#flushing = true;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#flush(), 15);
  }
  async #flush() {
    this.#timer = null;
    if (this.#writing) { this.#again = true; return; }
    this.#writing = true;
    try {
      await this.#file.write(this.#lines.join('\n'), 0, 'utf8');
      this.#writing = false;
      if (this.#again) { this.#again = false; return this.#changed(); }
      this.#flushing = !!this.#timer;
      if (!this.#flushing) this.#reader.emit('flushHistory');
    } catch { this.#writing = false; }
  }
  async closeHandle() {
    const file = this.#file;
    this.#file = null;
    try { await file?.close(); } catch { /* it is gone */ }
  }
}
module.exports = { History };
