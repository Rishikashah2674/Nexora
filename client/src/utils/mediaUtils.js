export const MAX_POST_IMAGES = 10;
export const MAX_POST_VIDEOS = 1;
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const ALLOWED_IMAGE_EXTENSIONS = /\.(jpg|jpeg|png|webp)$/i;
export const ALLOWED_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm']);
export const ALLOWED_VIDEO_EXTENSIONS = /\.(mp4|webm)$/i;

export const getMediaBaseUrls = () => {
    let rawPublicFolder = '';
    try {
        rawPublicFolder = (process.env.REACT_APP_PUBLIC_FOLDER || '').trim();
    } catch (_e) {
        rawPublicFolder = '';
    }

    let rawApiUrl = '';
    try {
        rawApiUrl = (process.env.REACT_APP_API_URL || '').trim().replace(/\/+$/, '');
    } catch (_e) {
        rawApiUrl = '';
    }

    let nodeEnv = '';
    try {
        nodeEnv = process.env.NODE_ENV || '';
    } catch (_e) {
        nodeEnv = '';
    }
    const isProd = nodeEnv === 'production';

    const rawImagesBase =
        rawPublicFolder ||
        (rawApiUrl ? `${rawApiUrl}/images/` : isProd ? '/images/' : 'http://localhost:5000/images/');
    const imagesBase = rawImagesBase.endsWith('/') ? rawImagesBase : `${rawImagesBase}/`;

    let videosBase;
    if (/\/images\/?$/i.test(imagesBase)) {
        videosBase = imagesBase.replace(/\/images\/?$/i, '/videos/');
    } else if (rawApiUrl) {
        videosBase = `${rawApiUrl}/videos/`;
    } else {
        videosBase = isProd ? '/videos/' : 'http://localhost:5000/videos/';
    }

    return { imagesBase, videosBase };
};

export const getPublicImagesBase = () => getMediaBaseUrls().imagesBase;

export const resolveMediaUrl = (itemOrFilename, explicitType = null, mediaTokenOverride = null) => {
    if (!itemOrFilename) return '';
    const isObj = typeof itemOrFilename === 'object';
    const filename = isObj ? (itemOrFilename.filename || '') : String(itemOrFilename);
    const type = isObj ? itemOrFilename.type || itemOrFilename.mediaType : explicitType;
    const token = mediaTokenOverride || (isObj ? itemOrFilename.mediaToken : null);
    const clean = filename.trim();
    if (!clean) return '';

    const { imagesBase, videosBase } = getMediaBaseUrls();
    const isVideo = type === 'video' || ALLOWED_VIDEO_EXTENSIONS.test(clean);
    const base = (isVideo ? videosBase : imagesBase) + clean;
    return token ? `${base}?mediaToken=${encodeURIComponent(token)}` : base;
};

export const getNormalizedPostMedia = (post) => {
    if (!post) return [];

    const tokenMap = post.mediaTokens && typeof post.mediaTokens === 'object' ? post.mediaTokens : null;

    if (Array.isArray(post.media) && post.media.length > 0) {
        return post.media
            .filter((item) => item && typeof item.filename === 'string' && item.filename.trim())
            .map((item, idx) => {
                const filename = item.filename.trim();
                const mediaToken = item.mediaToken || (tokenMap ? tokenMap[filename] : undefined);
                return {
                    type: item.type === 'video' ? 'video' : 'image',
                    filename,
                    mimeType: typeof item.mimeType === 'string' ? item.mimeType : '',
                    size: typeof item.size === 'number' ? item.size : 0,
                    order: typeof item.order === 'number' ? item.order : idx,
                    ...(mediaToken ? { mediaToken } : {})
                };
            })
            .sort((a, b) => a.order - b.order);
    }

    if (typeof post.image === 'string' && post.image.trim()) {
        const filename = post.image.trim();
        const mediaToken = tokenMap ? tokenMap[filename] : undefined;
        return [
            {
                type: 'image',
                filename,
                mimeType: '',
                size: 0,
                order: 0,
                ...(mediaToken ? { mediaToken } : {})
            }
        ];
    }

    return [];
};

export const formatFileSize = (bytes) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const isImageFile = (file) => {
    const mime = (file?.type || '').toLowerCase();
    const name = file?.name || '';
    return ALLOWED_IMAGE_MIME_TYPES.has(mime) && ALLOWED_IMAGE_EXTENSIONS.test(name);
};

const isVideoFile = (file) => {
    const mime = (file?.type || '').toLowerCase();
    const name = file?.name || '';
    return ALLOWED_VIDEO_MIME_TYPES.has(mime) && ALLOWED_VIDEO_EXTENSIONS.test(name);
};

/**
 * Validates newly selected browser FileList/Array against current composer/editor selection rules.
 * Rules:
 * - Only JPG/JPEG/PNG/WebP images (<=5MB, max 10) OR MP4/WebM video (<=50MB, max 1)
 * - Cannot combine images and video in the same post
 */
export const validateSelectedMediaFiles = (
    incomingFiles,
    { currentImageCount = 0, hasCurrentVideo = false, allowReplaceVideo = false } = {}
) => {
    const files = Array.from(incomingFiles || []).filter(Boolean);
    if (files.length === 0) {
        return { valid: false, mediaType: null, validFiles: [], error: '' };
    }

    const detectedImages = [];
    const detectedVideos = [];

    for (const file of files) {
        if (isImageFile(file)) {
            if (file.size > MAX_IMAGE_SIZE_BYTES) {
                return {
                    valid: false,
                    mediaType: 'image',
                    validFiles: [],
                    error: `"${file.name}" exceeds the 5 MB image size limit.`
                };
            }
            detectedImages.push(file);
        } else if (isVideoFile(file)) {
            if (file.size > MAX_VIDEO_SIZE_BYTES) {
                return {
                    valid: false,
                    mediaType: 'video',
                    validFiles: [],
                    error: `"${file.name}" exceeds the 50 MB video size limit.`
                };
            }
            detectedVideos.push(file);
        } else {
            return {
                valid: false,
                mediaType: null,
                validFiles: [],
                error: `"${file.name}" is not a supported format. Allowed: JPG, JPEG, PNG, WebP images or MP4, WebM videos.`
            };
        }
    }

    if (detectedImages.length > 0 && detectedVideos.length > 0) {
        return {
            valid: false,
            mediaType: null,
            validFiles: [],
            error: 'Cannot select images and a video in the same post. Choose either images (up to 10) or 1 video.'
        };
    }

    if (detectedVideos.length > 0) {
        if (currentImageCount > 0) {
            return {
                valid: false,
                mediaType: null,
                validFiles: [],
                error: 'Remove selected images before adding a video (images and video cannot be mixed).'
            };
        }
        if (detectedVideos.length > MAX_POST_VIDEOS) {
            return {
                valid: false,
                mediaType: 'video',
                validFiles: [],
                error: 'Only 1 video is allowed per post.'
            };
        }
        if (hasCurrentVideo && !allowReplaceVideo) {
            return {
                valid: false,
                mediaType: 'video',
                validFiles: [],
                error: 'Only 1 video is allowed per post. Remove or replace the current video first.'
            };
        }
        return { valid: true, mediaType: 'video', validFiles: [detectedVideos[0]], error: '' };
    }

    // Images branch
    if (hasCurrentVideo) {
        return {
            valid: false,
            mediaType: null,
            validFiles: [],
            error: 'Remove the selected video before adding images (images and video cannot be mixed).'
        };
    }

    if (currentImageCount + detectedImages.length > MAX_POST_IMAGES) {
        return {
            valid: false,
            mediaType: 'image',
            validFiles: [],
            error: `You can upload a maximum of ${MAX_POST_IMAGES} images per post (currently ${currentImageCount} selected).`
        };
    }

    return { valid: true, mediaType: 'image', validFiles: detectedImages, error: '' };
};
