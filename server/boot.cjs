const http = require('http');
const port = parseInt(process.env.PORT || '5000', 10);

const tempServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Equity Decision Desk</title><meta http-equiv="refresh" content="2"></head><body style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:system-ui;background:#0f172a;color:#e2e8f0"><div style="text-align:center"><h2>Starting up...</h2><p>Please wait a moment</p></div></body></html>');
});

tempServer.listen({ port, host: '0.0.0.0', reusePort: true }, () => {
  console.log('Boot: healthcheck server ready on port ' + port);
  global.__tempServer = tempServer;
  setTimeout(() => {
    require('./index.cjs');
  }, 500);
});
