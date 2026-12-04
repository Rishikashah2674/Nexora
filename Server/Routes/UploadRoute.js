import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'url';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import postModel from '../Models/postModel.js';
import StoryModel from '../Models/storyModel.js';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const IMAGES_DIR = path.resolve(__dirname, '..', 'public', 'images');
export const VIDEOS_DIR = path.resolve(__dirname, '..', 'public', 'videos');
export const CHAT_MEDIA_DIR = process.env.CHAT_MEDIA_DIR
    ? path.resolve(process.env.CHAT_MEDIA_DIR)
    : path.resolve(__dirname, '..', 'private', 'chat_media');

// Ensure upload destinations exist
if (!fs.existsSync(IMAGES_DIR)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
}
if (!fs.existsSync(VIDEOS_DIR)) {
    fs.mkdirSync(VIDEOS_DIR, { recursive: true });
}
if (!fs.existsSync(CHAT_MEDIA_DIR)) {
    fs.mkdirSync(CHAT_MEDIA_DIR, { recursive: true });
}

// SEC-03 & Module 2.4: Strict MIME and extension allowlists
export const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const ALLOWED_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm']);
export const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.webm']);

export const PROTECTED_FILENAMES = new Set(['defaultprofile.png', 'defaultcover.jpg']);
export const MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const MAX_VIDEO_UPLOAD_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per video
export const MAX_MULTI_IMAGES_COUNT = 10;

const IMAGE_MIME_TO_EXTS = {
    'image/jpeg': new Set(['.jpg', '.jpeg']),
    'image/png': new Set(['.png']),
    'image/webp': new Set(['.webp'])
};

const VIDEO_MIME_TO_EXTS = {
    'video/mp4': new Set(['.mp4']),
    'video/webm': new Set(['.webm'])
};

/**
 * Validates that both MIME type and extension are supported and match each other.
 */
export const validateUploadFileType = (file, category = 'image') => {
    const mime = (file?.mimetype || '').toLowerCase().trim();
    const ext = (path.extname(file?.originalname || '') || '').toLowerCase();

    if (category === 'video') {
        const expectedExts = VIDEO_MIME_TO_EXTS[mime];
        if (!expectedExts || !ALLOWED_VIDEO_EXTENSIONS.has(ext) || !expectedExts.has(ext)) {
            return {
                valid: false,
                message: 'Invalid video file type or extension mismatch. Only MP4 and WebM videos are allowed.'
            };
        }
        return { valid: true, mediaType: 'video', mimeType: mime, ext };
    }

    const expectedExts = IMAGE_MIME_TO_EXTS[mime];
    if (!expectedExts || !ALLOWED_EXTENSIONS.has(ext) || !expectedExts.has(ext)) {
        return {
            valid: false,
            message: 'Invalid image file type or extension mismatch. Only JPG, JPEG, PNG, and WebP images are allowed.'
        };
    }
    return { valid: true, mediaType: 'image', mimeType: mime, ext };
};

/**
 * Generates a unique, collision-resistant server-side filename.
 * Client-supplied filenames are never used as the final stored filename.
 */
export const generateSafeUploadFilename = (file, category = null) => {
    const detectedExt = (path.extname(file?.originalname || '') || '').toLowerCase();
    const mime = (file?.mimetype || '').toLowerCase();

    const isVideo =
        category === 'video' ||
        ALLOWED_VIDEO_MIME_TYPES.has(mime) ||
        ALLOWED_VIDEO_EXTENSIONS.has(detectedExt);

    let ext;
    if (isVideo) {
        const fallbackVideoExt = mime === 'video/webm' ? '.webm' : '.mp4';
        ext = ALLOWED_VIDEO_EXTENSIONS.has(detectedExt) ? detectedExt : fallbackVideoExt;
    } else {
        const fallbackImgExt = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
        ext = ALLOWED_EXTENSIONS.has(detectedExt) ? detectedExt : fallbackImgExt;
    }

    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
    return `nexora-${uniqueSuffix}${ext}`;
};

export const generateSafeChatMediaFilename = (file) => {
    const detectedExt = (path.extname(file?.originalname || '') || '').toLowerCase();
    const mime = (file?.mimetype || '').toLowerCase();
    const fallbackImgExt = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
    const ext = ALLOWED_EXTENSIONS.has(detectedExt) ? detectedExt : fallbackImgExt;
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
    return `nexora-chat-${uniqueSuffix}${ext}`;
};

export const resolveSafeChatMediaPath = (filename = '') => {
    if (!filename || typeof filename !== 'string') return null;
    const trimmed = filename.trim();
    const cleanName = path.basename(trimmed);
    if (
        cleanName !== trimmed ||
        !/^nexora-chat-\d+-[a-f0-9]{16}\.(jpg|jpeg|png|webp)$/i.test(cleanName)
    ) {
        return null;
    }
    const resolvedDir = path.resolve(CHAT_MEDIA_DIR);
    const resolvedFile = path.resolve(resolvedDir, cleanName);
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
        return null;
    }
    return { cleanName, resolvedFile };
};

/**
 * Inspects leading magic bytes of an image file or Buffer to guard against MIME/extension spoofing.
 */
export const validateImageMagicBytes = async (filePathOrBuffer, expectedMime = null) => {
    let header;
    try {
        if (Buffer.isBuffer(filePathOrBuffer)) {
            header = filePathOrBuffer.subarray(0, 16);
        } else if (typeof filePathOrBuffer === 'string') {
            const fh = await fs.promises.open(filePathOrBuffer, 'r');
            try {
                header = Buffer.alloc(16);
                const { bytesRead } = await fh.read(header, 0, 16, 0);
                header = header.subarray(0, bytesRead);
            } finally {
                await fh.close();
            }
        } else {
            return { valid: false, message: 'Invalid image payload' };
        }
    } catch (_err) {
        return { valid: false, message: 'Unable to inspect uploaded image file' };
    }

    if (!header || header.length < 4) {
        return { valid: false, message: 'Uploaded file is empty or corrupted' };
    }

    let detectedMime = null;
    // JPEG: FF D8 FF
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
        detectedMime = 'image/jpeg';
    } else if (
        // PNG: 89 50 4E 47 0D 0A 1A 0A
        header.length >= 8 &&
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47 &&
        header[4] === 0x0d &&
        header[5] === 0x0a &&
        header[6] === 0x1a &&
        header[7] === 0x0a
    ) {
        detectedMime = 'image/png';
    } else if (
        // WebP: RIFF....WEBP
        header.length >= 12 &&
        header.subarray(0, 4).toString('ascii') === 'RIFF' &&
        header.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
        detectedMime = 'image/webp';
    }

    if (!detectedMime) {
        return {
            valid: false,
            message: 'File contents do not match a valid JPG, JPEG, PNG, or WebP image'
        };
    }

    if (expectedMime && expectedMime.toLowerCase().trim() !== detectedMime) {
        return {
            valid: false,
            message: 'Uploaded file content does not match its declared image type'
        };
    }

    return { valid: true, detectedMime };
};

export const resolveMediaBaseDir = (filename = '', explicitType = null) => {
    const cleanName = typeof filename === 'string' ? filename.trim().toLowerCase() : '';
    if (explicitType === 'video' || /\.(mp4|webm)$/i.test(cleanName)) {
        return VIDEOS_DIR;
    }
    return IMAGES_DIR;
};

/**
 * Signs a short-lived upload receipt bound to exact uploader, generated filename, media type, and purpose.
 */
export const signUploadCleanupToken = (filename, userId, options = {}) => {
    const secret = process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
    const inferredType = /\.(mp4|webm)$/i.test(filename || '') ? 'video' : 'image';
    return jwt.sign(
        {
            filename,
            userId: userId.toString(),
            purpose: 'upload_cleanup',
            mediaType: options.mediaType || inferredType,
            uploadPurpose: options.uploadPurpose || 'post_media'
        },
        secret,
        { expiresIn: '30m' }
    );
};

/**
 * Signs a short-lived, file-scoped HMAC token granting an already-authorized viewer
 * access to private post or story media URLs rendered in <img> / <video> tags.
 */
export const signMediaAccessToken = ({ filename, viewerId, ttlMs = 30 * 60 * 1000 } = {}) => {
    if (!filename || !viewerId) return null;
    const cleanFilename = path.basename(String(filename).trim());
    if (!cleanFilename) return null;
    const secret = process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
    const exp = Date.now() + ttlMs;
    const payloadStr = `${cleanFilename}|${String(viewerId)}|${exp}`;
    const sig = crypto.createHmac('sha256', secret).update(payloadStr).digest('hex');
    return `${String(viewerId)}.${exp}.${sig}`;
};

export const verifyMediaAccessToken = ({ filename, mediaToken } = {}) => {
    if (!filename || !mediaToken || typeof mediaToken !== 'string') {
        return { valid: false, reason: 'Missing media token' };
    }
    const cleanFilename = path.basename(String(filename).trim());
    const parts = mediaToken.trim().split('.');
    if (parts.length !== 3) {
        return { valid: false, reason: 'Malformed media token' };
    }
    const [viewerId, expStr, providedSig] = parts;
    const exp = Number(expStr);
    if (!viewerId || !Number.isFinite(exp) || exp <= Date.now() || !/^[a-f0-9]{64}$/i.test(providedSig)) {
        return { valid: false, reason: 'Expired or invalid media token' };
    }

    const secret = process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
    const payloadStr = `${cleanFilename}|${viewerId}|${exp}`;
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadStr).digest('hex');
    try {
        const a = Buffer.from(providedSig, 'hex');
        const b = Buffer.from(expectedSig, 'hex');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            return { valid: false, reason: 'Invalid media token signature' };
        }
    } catch (_err) {
        return { valid: false, reason: 'Invalid media token signature' };
    }
    return { valid: true, viewerId };
};

/**
 * Verifies an upload token for ownership, filename, mediaType, and upload purpose.
 */
export const verifyUploadToken = ({
    filename,
    uploadToken,
    requesterId,
    expectedType = null,
    expectedPurpose = null
}) => {
    if (!filename || typeof filename !== 'string' || !uploadToken || typeof uploadToken !== 'string' || !requesterId) {
        return { valid: false, reason: 'Missing upload authorization credentials' };
    }

    const cleanName = path.basename(filename.trim());
    if (cleanName !== filename.trim()) {
        return { valid: false, reason: 'Invalid filename format' };
    }

    let decoded;
    try {
        const secret = process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
        decoded = jwt.verify(uploadToken, secret);
    } catch (_err) {
        return { valid: false, reason: 'Invalid or expired upload token' };
    }

    if (
        !decoded ||
        decoded.purpose !== 'upload_cleanup' ||
        decoded.filename !== cleanName ||
        decoded.userId !== requesterId.toString()
    ) {
        return { valid: false, reason: 'Upload token does not match file or requester' };
    }

    if (expectedType && decoded.mediaType && decoded.mediaType !== expectedType) {
        return { valid: false, reason: 'Upload token media type mismatch' };
    }

    if (expectedPurpose && decoded.uploadPurpose && decoded.uploadPurpose !== expectedPurpose) {
        return { valid: false, reason: 'Upload token purpose mismatch' };
    }

    return { valid: true, decoded };
};

/**
 * Safely deletes a newly uploaded file if and only if:
 * 1. The uploadToken is valid, unexpired, and matches filename and requesterId.
 * 2. The filename is a safe server-generated image or video filename inside its configured upload dir.
 * 3. No persisted post references the filename.
 */
export const safeCleanupUploadedFile = async ({
    filename,
    uploadToken,
    requesterId,
    baseDir = null,
    mediaType = null
}) => {
    if (!filename || typeof filename !== 'string' || !uploadToken || !requesterId) {
        return { cleaned: false, reason: 'Missing required cleanup credentials' };
    }

    const cleanName = path.basename(filename.trim());
    if (
        cleanName !== filename.trim() ||
        PROTECTED_FILENAMES.has(cleanName.toLowerCase()) ||
        !/^nexora-\d+-[a-f0-9]{16}\.(jpg|jpeg|png|webp|mp4|webm)$/i.test(cleanName)
    ) {
        return { cleaned: false, reason: 'Invalid filename format for cleanup' };
    }

    const tokenCheck = verifyUploadToken({ filename: cleanName, uploadToken, requesterId });
    if (!tokenCheck.valid) {
        return { cleaned: false, reason: tokenCheck.reason };
    }

    const targetBaseDir = baseDir || resolveMediaBaseDir(cleanName, mediaType || tokenCheck.decoded?.mediaType);
    const resolvedDir = path.resolve(targetBaseDir);
    const resolvedFile = path.resolve(resolvedDir, cleanName);
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
        return { cleaned: false, reason: 'Unsafe target path' };
    }

    if (
        mongoose.connection?.readyState === 1 ||
        postModel.exists !== mongoose.Model.exists
    ) {
        const isReferenced = await postModel.exists({
            $or: [{ image: cleanName }, { 'media.filename': cleanName }]
        });
        if (isReferenced) {
            return { cleaned: false, reason: 'File is referenced by an existing post' };
        }
    }

    if (
        mongoose.connection?.readyState === 1 ||
        StoryModel.exists !== mongoose.Model.exists
    ) {
        const isReferencedByStory = await StoryModel.exists({ filename: cleanName });
        if (isReferencedByStory) {
            return { cleaned: false, reason: 'File is referenced by an existing story' };
        }
    }

    try {
        await fs.promises.unlink(resolvedFile);
        return { cleaned: true, filename: cleanName };
    } catch (err) {
        if (err.code === 'ENOENT') {
            return { cleaned: true, alreadyRemoved: true, filename: cleanName };
        }
        return { cleaned: false, reason: err.message };
    }
};

export const safeCleanupUploadedFiles = async (items = [], requesterId) => {
    if (!Array.isArray(items) || items.length === 0) return [];
    const results = [];
    for (const item of items) {
        if (!item?.filename || !item?.uploadToken) continue;
        const result = await safeCleanupUploadedFile({
            filename: item.filename,
            uploadToken: item.uploadToken,
            requesterId,
            mediaType: item.type || null
        });
        results.push(result);
    }
    return results;
};

export const cleanupPartialMulterFiles = async (files = []) => {
    if (!Array.isArray(files) || files.length === 0) return;
    for (const f of files) {
        if (f?.path) {
            try {
                await fs.promises.unlink(f.path);
            } catch (_err) {
                // Best-effort removal for rejected multipart batch
            }
        }
    }
};

const router = express.Router();

const imageStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, IMAGES_DIR);
    },
    filename: (_req, file, cb) => {
        cb(null, generateSafeUploadFilename(file, 'image'));
    },
});

const chatImageStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, CHAT_MEDIA_DIR);
    },
    filename: (_req, file, cb) => {
        cb(null, generateSafeChatMediaFilename(file));
    },
});

const videoStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, VIDEOS_DIR);
    },
    filename: (_req, file, cb) => {
        cb(null, generateSafeUploadFilename(file, 'video'));
    },
});

const imageFileFilter = (_req, file, cb) => {
    const check = validateUploadFileType(file, 'image');
    if (check.valid) {
        cb(null, true);
    } else {
        cb(new Error(check.message), false);
    }
};

const videoFileFilter = (_req, file, cb) => {
    const check = validateUploadFileType(file, 'video');
    if (check.valid) {
        cb(null, true);
    } else {
        cb(new Error(check.message), false);
    }
};

// SEC-03: Enforce 5MB limit on single and multi image uploads
const uploadSingleImage = multer({
    storage: imageStorage,
    limits: {
        fileSize: MAX_UPLOAD_SIZE_BYTES,
        files: 1
    },
    fileFilter: imageFileFilter,
});

export const postImagesUpload = multer({
    storage: imageStorage,
    limits: {
        fileSize: MAX_UPLOAD_SIZE_BYTES,
        files: MAX_MULTI_IMAGES_COUNT
    },
    fileFilter: imageFileFilter,
});

export const chatImageUpload = multer({
    storage: chatImageStorage,
    limits: {
        fileSize: MAX_UPLOAD_SIZE_BYTES,
        files: 1
    },
    fileFilter: imageFileFilter,
});

// Module 2.4: Single video upload up to 50MB (MP4, WebM)
export const postVideoUpload = multer({
    storage: videoStorage,
    limits: {
        fileSize: MAX_VIDEO_UPLOAD_SIZE_BYTES,
        files: 1
    },
    fileFilter: videoFileFilter,
});

// Existing single-image upload route (used by ProfileModal and single-image uploads)
router.post('/', authMiddleWare, (req, res) => {
    uploadSingleImage.single("file")(req, res, (err) => {
        if (err instanceof multer.MulterError) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(400).json({ message: "File size exceeds 5MB limit" });
            }
            return res.status(400).json({ message: err.message });
        } else if (err) {
            return res.status(400).json({ message: err.message });
        }

        if (!req.file) {
            return res.status(400).json({ message: "No image file provided" });
        }

        const allowedPurposes = new Set(['profile_media', 'story_media']);
        const requestedPurpose = allowedPurposes.has(req.query?.purpose)
            ? req.query.purpose
            : 'post_media';
        const uploadToken = signUploadCleanupToken(req.file.filename, req.userId, {
            mediaType: 'image',
            uploadPurpose: requestedPurpose
        });

        return res.status(200).json({
            message: "File Uploaded Successfully",
            filename: req.file.filename,
            type: 'image',
            mimeType: req.file.mimetype,
            size: req.file.size,
            uploadToken
        });
    });
});

// Module 2.4: Multi-image upload route (1-10 images, max 5MB each)
router.post('/images', authMiddleWare, (req, res) => {
    postImagesUpload.array("files", MAX_MULTI_IMAGES_COUNT)(req, res, async (err) => {
        if (err) {
            await cleanupPartialMulterFiles(req.files);
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ message: "One or more images exceed the 5MB limit" });
                }
                if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
                    return res.status(400).json({ message: `Maximum ${MAX_MULTI_IMAGES_COUNT} images allowed per post` });
                }
            }
            return res.status(400).json({ message: err.message || "Failed to upload images" });
        }

        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ message: "No image files provided" });
        }

        const files = req.files.map((file, idx) => ({
            type: 'image',
            filename: file.filename,
            mimeType: file.mimetype,
            size: file.size,
            order: idx,
            uploadToken: signUploadCleanupToken(file.filename, req.userId, {
                mediaType: 'image',
                uploadPurpose: 'post_media'
            })
        }));

        return res.status(200).json({
            message: "Images Uploaded Successfully",
            count: files.length,
            files
        });
    });
});

// Module 2.4: Video upload route (single video MP4/WebM, max 50MB)
router.post('/video', authMiddleWare, (req, res) => {
    postVideoUpload.single("file")(req, res, async (err) => {
        if (err) {
            if (req.file?.path) {
                await cleanupPartialMulterFiles([req.file]);
            }
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ message: "Video size exceeds 50MB limit" });
                }
                if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
                    return res.status(400).json({ message: "Only 1 video can be uploaded per post" });
                }
            }
            return res.status(400).json({ message: err.message || "Failed to upload video" });
        }

        if (!req.file) {
            return res.status(400).json({ message: "No video file provided" });
        }

        const requestedPurpose = req.query?.purpose === 'story_media' ? 'story_media' : 'post_media';
        const uploadToken = signUploadCleanupToken(req.file.filename, req.userId, {
            mediaType: 'video',
            uploadPurpose: requestedPurpose
        });

        return res.status(200).json({
            message: "Video Uploaded Successfully",
            filename: req.file.filename,
            type: 'video',
            mimeType: req.file.mimetype,
            size: req.file.size,
            file: {
                type: 'video',
                filename: req.file.filename,
                mimeType: req.file.mimetype,
                size: req.file.size,
                order: 0,
                uploadToken
            },
            uploadToken
        });
    });
});

// Authenticated cleanup endpoint for orphaned newly-uploaded image(s) or video
router.delete('/cleanup', authMiddleWare, async (req, res) => {
    const body = req.body || {};

    if (Array.isArray(body.items) && body.items.length > 0) {
        const results = await safeCleanupUploadedFiles(body.items, req.userId);
        const cleanedCount = results.filter((r) => r.cleaned).length;
        return res.status(200).json({
            message: `Cleaned up ${cleanedCount} orphaned upload(s)`,
            results
        });
    }

    const { filename, uploadToken, type } = body;
    const result = await safeCleanupUploadedFile({
        filename,
        uploadToken,
        requesterId: req.userId,
        mediaType: type || null
    });

    if (!result.cleaned) {
        return res.status(400).json({ message: result.reason || 'Cleanup rejected' });
    }

    return res.status(200).json({
        message: 'Orphaned upload cleaned up successfully',
        filename: result.filename
    });
});

export default router;
