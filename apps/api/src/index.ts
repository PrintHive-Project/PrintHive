import express from 'express';
import cors from 'cors';
import { config } from './config';
import { errorHandler } from './http';
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth';
import { usersRouter } from './routes/users';
import { seedOperator } from './services/auth';
import { mailConfigured } from './services/mailer';

const app = express();

// Kein Cookie-Login, sondern Bearer-Token: daher ist CORS für alle Herkünfte unkritisch
app.use(cors());
app.use(express.json({ limit: '100kb' }));

// API Routen
app.use('/api/v1', healthRouter);
app.use('/api/v1', authRouter);
app.use('/api/v1', usersRouter);
app.use(errorHandler);

seedOperator().then(() => {
  app.listen(config.port, () => {
    console.log(`PrintHive Backend API laeuft auf Port ${config.port} (${config.env})`);
    console.log(`Health-Check verfuegbar unter http://localhost:${config.port}/api/v1/health`);
    if (!mailConfigured) {
      console.log('Hinweis: SMTP ist nicht eingerichtet. Bestätigungscodes erscheinen hier in der Konsole statt per Mail.');
    }
  });
});
