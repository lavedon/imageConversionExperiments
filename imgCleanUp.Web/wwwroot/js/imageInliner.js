// ============================================================
// Approach 1: fetch + FileReader (textarea / DOMParser)
// ============================================================
export async function inlineImages(html) {
    console.log('[inlineImages] Input HTML length:', html.length);

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const imgs = doc.querySelectorAll('img[src]');
    console.log('[inlineImages] Found images:', imgs.length);

    const results = { inlined: 0, removed: 0, errors: [] };

    for (const img of imgs) {
        if (img.src.startsWith('data:')) continue;
        console.log('[inlineImages] Processing:', img.src);
        try {
            const dataUrl = await fetchAsDataUrl(img.src);
            img.src = dataUrl;
            results.inlined++;
        } catch (e) {
            console.error('[inlineImages] Failed:', img.src, e.message);
            results.errors.push(`${img.src}: ${e.message}`);
            img.removeAttribute('src');
            results.removed++;
        }
    }

    results.html = doc.body.innerHTML;
    return results;
}

// ============================================================
// Approach 2: fetch + FileReader on live DOM elements
// ============================================================
export async function inlineImagesFromDom(containerSelector) {
    const container = document.querySelector(containerSelector);
    if (!container) return { error: 'Container not found', inlined: 0, removed: 0, errors: [], html: '' };

    const imgs = container.querySelectorAll('img[src]');
    console.log('[inlineFromDom] Found images:', imgs.length);

    const results = { inlined: 0, removed: 0, errors: [] };

    for (const img of imgs) {
        if (img.src.startsWith('data:')) continue;
        try {
            const dataUrl = await fetchAsDataUrl(img.src);
            img.src = dataUrl;
            results.inlined++;
        } catch (e) {
            console.error('[inlineFromDom] Failed:', img.src, e.message);
            results.errors.push(`${img.src}: ${e.message}`);
            img.removeAttribute('src');
            results.removed++;
        }
    }

    results.html = container.innerHTML;
    return results;
}

// ============================================================
// Approach 3: Blob FileReader — reads the image as a blob
//   via fetch (served from browser cache), then uses
//   FileReader.readAsDataURL() to get the base64 data URI.
//
//   This preserves the ORIGINAL image data:
//   - No re-encoding (unlike canvas)
//   - No quality/compression loss
//   - No metadata loss (EXIF, rotation, etc.)
//   - Correct MIME type from the actual blob
//
//   Falls back to canvas if fetch fails (e.g. CORS).
// ============================================================
export async function inlineImagesViaBlob(containerSelector) {
    const container = document.querySelector(containerSelector);
    if (!container) return { error: 'Container not found', inlined: 0, removed: 0, errors: [], html: '' };

    const imgs = container.querySelectorAll('img[src]');
    console.log('[blob] Found images:', imgs.length);

    const results = { inlined: 0, removed: 0, errors: [], details: [] };

    for (const img of imgs) {
        const originalSrc = img.src;
        if (originalSrc.startsWith('data:')) continue;

        console.log('[blob] Processing:', originalSrc);

        // Try blob approach first, fall back to canvas
        let dataUrl = null;
        let method = '';

        try {
            dataUrl = await fetchAsDataUrl(originalSrc);
            method = 'blob/FileReader';
        } catch (fetchErr) {
            console.warn('[blob] Fetch failed, trying canvas fallback:', fetchErr.message);
            try {
                dataUrl = await canvasFallback(img);
                method = 'canvas fallback';
            } catch (canvasErr) {
                console.error('[blob] Both methods failed:', originalSrc, canvasErr.message);
                results.errors.push(`${originalSrc}: blob(${fetchErr.message}), canvas(${canvasErr.message})`);
                img.removeAttribute('src');
                img.alt = `[image removed: ${img.alt || 'unknown'}]`;
                results.removed++;
                results.details.push({ src: truncate(originalSrc), method: 'FAILED', size: 0 });
                continue;
            }
        }

        img.src = dataUrl;
        results.inlined++;
        const sizeKb = Math.round(dataUrl.length / 1024);
        console.log(`[blob] Inlined via ${method}: ${sizeKb}KB`);
        results.details.push({ src: truncate(originalSrc), method, size: sizeKb });
    }

    results.html = container.innerHTML;

    // Append converted HTML to output div if it exists
    const outputDiv = document.getElementById(containerSelector.replace('#', '') + '-output');
    if (outputDiv) {
        outputDiv.innerHTML = '';
        const heading = document.createElement('h4');
        heading.textContent = 'Rendered Preview (via appendChild)';
        outputDiv.appendChild(heading);

        const preview = document.createElement('div');
        preview.className = 'border p-3';
        preview.innerHTML = results.html;
        outputDiv.appendChild(preview);
    }

    return results;
}

// ============================================================
// Approach 4: Canvas-only (for comparison)
// ============================================================
export async function inlineImagesViaCanvas(containerSelector) {
    const container = document.querySelector(containerSelector);
    if (!container) return { error: 'Container not found', inlined: 0, removed: 0, errors: [], html: '' };

    const imgs = container.querySelectorAll('img[src]');
    console.log('[canvas] Found images:', imgs.length);

    const results = { inlined: 0, removed: 0, errors: [], details: [] };

    for (const img of imgs) {
        const originalSrc = img.src;
        if (originalSrc.startsWith('data:')) continue;

        console.log('[canvas] Processing:', originalSrc);
        try {
            const dataUrl = await canvasFallback(img);
            img.src = dataUrl;
            results.inlined++;
            const sizeKb = Math.round(dataUrl.length / 1024);
            results.details.push({ src: truncate(originalSrc), method: 'canvas', size: sizeKb });
        } catch (e) {
            console.error('[canvas] Failed:', originalSrc, e.message);
            results.errors.push(`${originalSrc}: ${e.message}`);
            img.removeAttribute('src');
            img.alt = `[image removed: ${img.alt || 'unknown'}]`;
            results.removed++;
            results.details.push({ src: truncate(originalSrc), method: 'FAILED', size: 0 });
        }
    }

    results.html = container.innerHTML;

    // Append converted HTML to output div if it exists
    const canvasOutputDiv = document.getElementById(containerSelector.replace('#', '') + '-output');
    if (canvasOutputDiv) {
        canvasOutputDiv.innerHTML = '';
        const heading = document.createElement('h4');
        heading.textContent = 'Rendered Preview (via appendChild)';
        canvasOutputDiv.appendChild(heading);

        const preview = document.createElement('div');
        preview.className = 'border p-3';
        preview.innerHTML = results.html;
        canvasOutputDiv.appendChild(preview);
    }

    return results;
}


// ============================================================
// Shared helpers
// ============================================================

/**
 * Fetches a URL as a blob (likely from browser cache),
 * then reads it as a data URL via FileReader.
 * Preserves original image data — no re-encoding.
 */
async function fetchAsDataUrl(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const blob = await response.blob();
    console.log(`[fetchAsDataUrl] Blob type: ${blob.type}, size: ${blob.size} bytes`);

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('FileReader failed'));
        reader.readAsDataURL(blob);
    });
}

/**
 * Canvas fallback — draws the already-rendered img element
 * to a canvas, then extracts via toBlob() + FileReader.
 * Uses toBlob() instead of toDataURL() for better performance
 * and memory usage on large images.
 */
function canvasFallback(imgElement) {
    return new Promise((resolve, reject) => {
        const convert = () => {
            if (imgElement.naturalWidth === 0) {
                reject(new Error('Image failed to load (naturalWidth is 0)'));
                return;
            }

            const mime = getMimeFromSrc(imgElement.src);
            const canvas = document.createElement('canvas');
            canvas.width = imgElement.naturalWidth;
            canvas.height = imgElement.naturalHeight;

            const ctx = canvas.getContext('2d');
            ctx.drawImage(imgElement, 0, 0);

            // Use toBlob() instead of toDataURL() — better perf, no URL length limits
            canvas.toBlob(
                (blob) => {
                    if (!blob) {
                        reject(new Error('canvas.toBlob() returned null'));
                        return;
                    }
                    console.log(`[canvasFallback] toBlob type: ${blob.type}, size: ${blob.size} bytes`);

                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => reject(new Error('FileReader failed on canvas blob'));
                    reader.readAsDataURL(blob);
                },
                mime,
                0.95 // quality for lossy formats
            );
        };

        if (imgElement.complete) {
            convert();
        } else {
            imgElement.onload = convert;
            imgElement.onerror = () => reject(new Error('Image failed to load'));
        }
    });
}

const EXT_TO_MIME = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
};

function getMimeFromSrc(src) {
    try {
        const url = new URL(src, window.location.origin);
        const path = url.pathname.toLowerCase();
        for (const [ext, mime] of Object.entries(EXT_TO_MIME)) {
            if (path.endsWith(ext)) return mime;
        }
    } catch { }
    return 'image/png';
}

function truncate(str, len = 80) {
    return str.length > len ? str.substring(0, len) + '...' : str;
}
