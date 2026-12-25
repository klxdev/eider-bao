// A program that reads what another one writes later. Node prints the same.
import { spawn } from 'node:child_process';
const a = spawn('sh', ['-c', 'sleep 0.3; echo late']);
const b = spawn('cat', [], { stdio: [a.stdout, 'pipe', 'pipe'] });
b.stdout.on('data', (d) => console.log('got', `${d}`.trim())); b.stderr.on('data', (d) => console.log('err', `${d}`.trim())); b.on('exit', (c) => console.log(c));
