import express from 'express';
import cors from 'cors';
import { config } from './config';
import { healthRouter } from './routes/health';

const app = express();

app.use(cors());
app.use(express.json());

// API Routen
app.use('/api/v1', healthRouter);

app.listen(config.port, () => {
  console.log(`PrintHive Backend API laeuft auf Port ${config.port} (${config.env})`);
  console.log(`Health-Check verfuegbar unter http://localhost:${config.port}/api/v1/health`);
});
