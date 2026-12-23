// Serves the demo app at http://localhost:3000 (npm run demo).
import { readFileSync } from 'node:fs'
import http from 'node:http'

const port = Number(process.env.PORT ?? 3000)
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(readFileSync(new URL('./index.html', import.meta.url)))
}).listen(port, '127.0.0.1', () => console.log(`Demo app: http://localhost:${port}`))
