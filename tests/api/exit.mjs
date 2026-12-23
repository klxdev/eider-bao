process.on('exit', (code) => console.log('exiting with', code));
setInterval(() => {}, 1000);
queueMicrotask(() => { process.exit(5); });
console.log('before');
