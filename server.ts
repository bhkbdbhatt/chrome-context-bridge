import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

// Serve website at root
app.use(express.static(path.join(__dirname, 'website')));

// Serve extension files under /extension
app.use('/extension', express.static(path.join(__dirname)));

// API endpoint or status check
app.get('/api/status', (req, res) => {
  res.json({ status: 'ok', app: 'ContextBridge AI' });
});

app.listen(PORT, HOST, () => {
  console.log(`ContextBridge AI server running at http://${HOST}:${PORT}`);
});
