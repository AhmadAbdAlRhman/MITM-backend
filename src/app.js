const express  = require('express');
const cors     = require('cors');
const helmet   = require('helmet');

const env             = require('./config/env');
const corsOptions     = require('./config/cors');
const routes          = require('./routes');
const requestId       = require('./middleware/requestId.middleware');
const requestLogger   = require('./middleware/requestLogger.middleware');
const { apiLimiter }  = require('./middleware/rateLimit.middleware');
const errorHandler    = require('./middleware/error.middleware');
const notFound        = require('./middleware/notFound.middleware');

const app = express();

// X-Forwarded-For is honoured only from explicitly listed proxy addresses.
app.set('trust proxy', env.TRUST_PROXY.length ? env.TRUST_PROXY : false);

// First, so requests rejected by CORS or the body parser are recorded too.
app.use(requestId);
app.use(requestLogger);

app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json({ limit: '10kb' }));

app.use('/api', apiLimiter);
app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
