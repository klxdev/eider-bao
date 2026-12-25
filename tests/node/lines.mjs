// The lines in the stacks of CommonJS files are those of the file. Node prints the same.
import where from './lines/file.cjs';
console.log(where().match(/file\.cjs:(\d+)/)[1]);
try { where.falsy(); } catch (error) { console.log(error.message, error.stack.match(/file\.cjs:(\d+)/)[1]); }
