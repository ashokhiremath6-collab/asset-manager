const { fork } = require('child_process');
const http = require('http');
const port = parseInt(process.env.PORT || '5000', 10);

const tempServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Equity Decision Desk</title><meta http-equiv="refresh" content="3"></head><body style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:system-ui;background:#0f172a;color:#e2e8f0"><div style="text-align:center"><h2>Starting up...</h2><p>Please wait a moment</p></div></body></html>');
});

tempServer.listen({ port, host: '0.0.0.0', reusePort: true }, () => {
  console.log('Boot: healthcheck server ready on port ' + port);

  const path = require('path');
  const child = fork(path.join(__dirname, 'index.cjs'), [], {
    env: { ...process.env, __BOOT_MANAGED: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });

  child.on('message', (msg) => {
    if (msg === 'ready') {
      console.log('Boot: main app ready, closing boot server');
      tempServer.close();
    }
  });

  child.on('exit', (code) => {
    console.log('Boot: main app exited with code ' + code);
    process.exit(code || 1);
  });
});
