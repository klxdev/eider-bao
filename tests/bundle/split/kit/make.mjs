const made = new Map();
export class Thing { constructor(name) { this.name = `thing ${name}`; } }
export function make(name) { if (!made.has(name)) made.set(name, new Thing(name)); return made.get(name); }
