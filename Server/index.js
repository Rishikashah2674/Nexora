import dns from 'dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);
import express from 'express';
import http from 'http';
import mongoose from 'mongoose';
import bodyParser from 'body-parser';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { initSocketServer, getAllowedCorsOrigins } from './Services/socketService.js';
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

// App setup
const app = express();
const httpServer = http.createServer(app);
initSocketServer(httpServer);

// Serve static media assets safely relative to Server directory with privacy enforcement
app.use('/images', protectMediaAccess, express.static(imagesDir));
app.use('/videos', protectMediaAccess, express.static(videosDir));
app.use(express.static(publicDir));

// MiddleWare
app.use(bodyParser.json({ limit: "30mb", extended: true }));
app.use(bodyParser.urlencoded({ limit: "30mb", extended: true }));
app.use(cors({ origin: getAllowedCorsOrigins(), credentials: true }));

dotenv.config();

const PORT = process.env.PORT || 5000;

mongoose.connection.on('error', (error) => {
    console.error('MongoDB runtime error:', error?.message || error);
});

mongoose.connect(
    process.env.MONGO_DB, { useNewUrlParser: true, useUnifiedTopology: true }
).then(() =>
    httpServer.listen(PORT, () => console.log(`listening at ${PORT}`))
).catch((error) =>
    console.log('MongoDB connection error:', error?.message || error)
);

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
