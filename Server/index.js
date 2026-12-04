import 'dotenv/config';
import dns from 'dns';
if (process.platform === 'win32') {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
}
import express from 'express';
import http from 'http';
import mongoose from 'mongoose';
import bodyParser from 'body-parser';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { initSocketServer, isOriginAllowed } from './Services/socketService.js';
import AuthRoute from './Routes/AuthRoute.js';
import UserRoute from './Routes/UserRoute.js';
import PostRoute from './Routes/PostRoute.js';
import UploadRoute from './Routes/UploadRoute.js';
import AdminRoute from './Routes/AdminRoute.js';
import CommentRoute from './Routes/CommentRoute.js';
import NotificationRoute from './Routes/NotificationRoute.js';
import ConversationRoute from './Routes/ConversationRoute.js';
import MessageRoute from './Routes/MessageRoute.js';
import StoryRoute from './Routes/StoryRoute.js';
import protectMediaAccess from './Middleware/mediaAccessMiddleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');
const imagesDir = path.join(publicDir, 'images');
const videosDir = path.join(publicDir, 'videos');

const isProduction = process.env.NODE_ENV === 'production';

if (isProduction) {
    const missingEnv = [];
    if (!process.env.MONGO_DB) missingEnv.push('MONGO_DB');
    if (!process.env.JWT_KEY) missingEnv.push('JWT_KEY');
    if (missingEnv.length > 0) {
        console.error(`Missing required production environment variables: ${missingEnv.join(', ')}`);
        process.exit(1);
    }
}

// App setup
const app = express();
app.set('trust proxy', 1);
const httpServer = http.createServer(app);
initSocketServer(httpServer);

// MiddleWare
app.use(bodyParser.json({ limit: "30mb", extended: true }));
app.use(bodyParser.urlencoded({ limit: "30mb", extended: true }));
const corsOptions = {
    origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
            return callback(null, true);
        }
        const corsErr = new Error('Origin not allowed by CORS');
        corsErr.statusCode = 403;
        return callback(corsErr);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Health check endpoint for Render monitoring and readiness verification
const DB_STATE_LABELS = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
};

app.get('/health', (_req, res) => {
    const readyState = mongoose.connection?.readyState ?? 0;
    const isConnected = readyState === 1;
    res.status(isConnected ? 200 : 503).json({
        status: isConnected ? 'ok' : 'degraded',
        database: DB_STATE_LABELS[readyState] || 'unknown',
        uptime: Math.round(process.uptime())
    });
});

// Serve static media assets safely relative to Server directory with privacy enforcement
app.use('/images', protectMediaAccess, express.static(imagesDir));
app.use('/videos', protectMediaAccess, express.static(videosDir));
app.use(express.static(publicDir));

// Routes
app.use('/auth', AuthRoute);
app.use('/user', UserRoute);
app.use('/post', PostRoute);
app.use('/upload', UploadRoute);
app.use('/admin', AdminRoute);
app.use('/comment', CommentRoute);
app.use('/notification', NotificationRoute);
app.use('/conversation', ConversationRoute);
app.use('/message', MessageRoute);
app.use('/story', StoryRoute);

// 404 & global Express error handling
app.use((req, res) => {
    res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return res.status(400).json({ message: 'Invalid JSON request payload' });
    }
    const status = err?.statusCode || err?.status || 500;
    const safeMessage =
        status >= 500 && isProduction
            ? 'Internal server error'
            : err?.message || 'Internal server error';
    if (status >= 500) {
        console.error('Unhandled server error:', err?.message || err);
    }
    return res.status(status).json({ message: safeMessage });
});

const PORT = process.env.PORT || 5000;

mongoose.connection.on('error', (error) => {
    console.error('MongoDB runtime error:', error?.message || error);
});

if (!process.env.MONGO_DB) {
    console.error('MONGO_DB environment variable is not set.');
    process.exit(1);
}

const connectWithRetry = async () => {
    try {
        await mongoose.connect(process.env.MONGO_DB, {
            useNewUrlParser: true,
            useUnifiedTopology: true,
            serverSelectionTimeoutMS: 10000
        });
        console.log('MongoDB connected');
    } catch (error) {
        console.error('MongoDB connection error (retrying in 10s):', error?.message || error);
        setTimeout(connectWithRetry, 10000);
    }
};

httpServer.listen(PORT, () => {
    console.log(`listening at ${PORT}`);
    connectWithRetry();
});
