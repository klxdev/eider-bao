// A command-line report over a web server's access log.
//   main.ts <log file> [--slow <ms>] [--json]
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { format, parse, startOfHour } from 'date-fns';

interface Entry { at: Date; method: string; path: string; status: number; ms: number }
interface Route { route: string; count: number; errors: number; p50: number; p99: number }

const LINE = /^\S+ \[(?<at>[^\]]+)\] "(?<method>[A-Z]+) (?<path>\S+)" (?<status>\d{3}) (?<ms>\d+)ms$/;

function* entries(text: string): Generator<Entry> {
  for (const line of text.split('\n')) {
    const g = LINE.exec(line)?.groups as Record<'at' | 'method' | 'path' | 'status' | 'ms', string> | undefined;
    if (!g) continue;
    const at = parse(g.at, 'dd/MMM/yyyy:HH:mm:ss', new Date(0));
    yield { at, method: g.method, path: g.path, status: +g.status, ms: +g.ms };
  }
}

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;

const routeOf = (e: Entry): string => `${e.method} ${e.path.replace(/\?.*$/, '').replace(/\/\d+(?=\/|$)/g, '/:id')}`;

function table<T extends object>(rows: T[], columns: (keyof T & string)[]): string {
  const cells = [columns as string[], ...rows.map((row) => columns.map((c) => String(row[c])))];
  const widths = columns.map((_, i) => Math.max(...cells.map((row) => row[i]!.length)));
  return cells.map((row) => row.map((c, i) => (i ? c.padStart(widths[i]!) : c.padEnd(widths[i]!))).join('  ')).join('\n');
}

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const slow = Number(flag('--slow') ?? 500);
const json = args.includes('--json');
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('usage: main.ts <log file> [--slow <ms>] [--json]');
  process.exit(2);
}

const all = [...entries(await readFile(file, 'utf8'))];
const routes: Route[] = Object.entries(Object.groupBy(all, routeOf))
  .map(([route, hits = []]) => {
    const times = hits.map((h) => h.ms).sort((a, b) => a - b);
    return {
      route, count: hits.length, errors: hits.filter((h) => h.status >= 500).length,
      p50: percentile(times, 0.5), p99: percentile(times, 0.99),
    };
  })
  .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route));

if (json) {
  console.log(JSON.stringify(routes, null, 2));
} else {
  console.log(`${basename(file)}: ${all.length} requests\n`);
  console.log(table(routes, ['route', 'count', 'errors', 'p50', 'p99']));
  console.log('\nper hour');
  const hours = Map.groupBy(all, (e) => +startOfHour(e.at));
  for (const [hour, hits] of [...hours].sort(([a], [b]) => a - b)) {
    console.log(`  ${format(hour, 'EEE d MMM HH:mm')}  ${'#'.repeat(Math.ceil(hits.length / 10))} ${hits.length}`);
  }
  const worst = all.filter((e) => e.ms > slow).toSorted((a, b) => b.ms - a.ms).slice(0, 3);
  console.log(`\nslower than ${slow} ms`);
  for (const e of worst) console.log(`  ${format(e.at, 'HH:mm:ss')}  ${e.method} ${e.path}  ${e.ms} ms`);
}
if (routes.some((r) => r.errors > 0)) process.exitCode = 1;
