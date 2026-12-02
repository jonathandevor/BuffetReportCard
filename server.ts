import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateCompanyReportCard, searchTickers } from './server/secEdgar.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Search public tickers from SEC EDGAR company directory
  app.get('/api/search', async (req, res) => {
    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
      const trimmed = rawQuery.trim().slice(0, 40);
      if (!trimmed) {
        res.json({ results: [] });
        return;
      }
      const results = await searchTickers(trimmed);
      res.json({ results });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to search SEC ticker directory.';
      res.status(502).json({ error: message });
    }
  });

  // Download SEC 10-K financial statements & evaluate Buffett's 8 rules
  app.get('/api/report/:ticker', async (req, res) => {
    try {
      const ticker = String(req.params.ticker || '').trim().toUpperCase();
      if (!/^[A-Z0-9.-]{1,10}$/.test(ticker)) {
        res.status(400).json({
          error: 'Invalid ticker format. Use 1 to 10 alphanumeric characters (e.g., AAPL, KO, BRK-B).',
        });
        return;
      }

      let requestedFy: number | undefined;
      if (typeof req.query.fy === 'string' && /^\d{4}$/.test(req.query.fy)) {
        const parsedFy = parseInt(req.query.fy, 10);
        if (parsedFy >= 2012 && parsedFy <= 2030) {
          requestedFy = parsedFy;
        }
      }

      const report = await generateCompanyReportCard(ticker, requestedFy);
      res.json(report);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to fetch SEC financial statements.';
      const statusCode = message.includes('not found') || message.includes('Invalid') ? 404 : 502;
      res.status(statusCode).json({ error: message });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Buffett Financial Report Card server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
