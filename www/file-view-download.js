// Only paths are persisted. File contents and Blob URLs belong to the live viewer.
const attachmentObjectUrls = new Map();
const attachmentPreviews = new WeakSet();

function updateAttachmentTransfer(path, status) {
	const request = fileRequests.get(path);
	if (request) request.status = status;
	for (const preview of document.querySelectorAll('#chat-container .chat-attachment[data-path]')) {
		if (preview.dataset.path === path && preview.dataset.fileReady === 'false') {
			preview.textContent = `${status} · ${preview.dataset.filename}`;
			preview.title = preview.textContent;
		}
	}
}

async function readAttachmentBlob(element) {
	const path = element.dataset.path;
	if (!path) throw new Error('Please attach this file again.');
	// 2026-09-15: Request attachment bytes from filesystem or browser storage.
	const file = await getStorageData(path, { as: 'blob' });
	if (!(file instanceof Blob)) throw new Error('Attachment was not found: ' + path);
	let mimeType = element.dataset.type || file.type || 'application/octet-stream';
	if (element.dataset.kind === 'text') {
		mimeType = 'text/plain;charset=utf-8';
	} else if (/\.pdf$/i.test(element.dataset.filename || '')) {
		mimeType = 'application/pdf';
	}
	return file.slice(0, file.size, mimeType);
}

async function getAttachmentObjectUrl(element) {
	const path = element.dataset.path;
	if (!attachmentObjectUrls.has(path)) {
		const pendingUrl = readAttachmentBlob(element).then(blob => URL.createObjectURL(blob));
		attachmentObjectUrls.set(path, pendingUrl);
		try {
			await pendingUrl;
		} catch (error) {
			attachmentObjectUrls.delete(path);
			throw error;
		}
	}
	return attachmentObjectUrls.get(path);
}

async function renderAttachmentPreviews() {
	for (const preview of document.querySelectorAll('#chat-container .chat-attachment[data-path]')) {
		if (attachmentPreviews.has(preview)) continue;
		attachmentPreviews.add(preview);
		try {
			preview.replaceChildren();
			preview.classList.remove('attachment-error');
			if (!await hasStoredFile(preview.dataset.path)) {
				preview.dataset.fileReady = 'false';
				const status = fileRequests.get(preview.dataset.path)?.status || 'Waiting for an available peer…';
				preview.textContent = `${status} · ${preview.dataset.filename}`;
				preview.title = preview.textContent;
				attachmentPreviews.delete(preview);
				continue;
			}
			preview.dataset.fileReady = 'true';
			preview.removeAttribute('title');
			if (preview.dataset.kind === 'image') {
				const image = document.createElement('img');
				image.alt = preview.dataset.filename;
				image.src = await getAttachmentObjectUrl(preview);
				await image.decode();
				if (preview.isConnected) {
					preview.appendChild(image);
					followChatIfNeeded();
				}
			} else {
				preview.classList.add('btn', 'primary-btn');
				preview.textContent = 'Download · ' + preview.dataset.filename;
			}
		} catch (error) {
			attachmentPreviews.delete(preview);
			preview.classList.add('attachment-error');
			preview.textContent = error.message;
			console.error('[Attachments] preview failed | path=' + preview.dataset.path + ' | error=' + error.message);
		}
	}
}

window.addEventListener('load', renderAttachmentPreviews);
document.addEventListener('chat-done', renderAttachmentPreviews);

document.addEventListener('click', async (event) => {
	const link = event.target.closest('#chat-container a.file-attachment-link, #user-input [data-tool="read_attachment"][data-kind="image"]');
	if (!link) return;
	event.preventDefault();
	event.stopPropagation();
	const isImage = link.dataset.kind === 'image';
	if (link.dataset.fileReady === 'false') return;

	let previewWindow = null;
	if (isImage) {
		const composer = link.closest('#user-input');
		if (composer) {
			let space = link.nextSibling;
			if (space?.nodeType !== Node.TEXT_NODE || !space.data.startsWith(' ')) {
				space = document.createTextNode(' ');
				link.after(space);
			}
			composer.focus({ preventScroll: true });
			window.getSelection().collapse(space, 1);
		}
		previewWindow = window.open('about:blank', '_blank', isImage ? 'popup,width=900,height=700,resizable=yes,scrollbars=yes' : '');
		if (!previewWindow) {
			trigger_error('Allow new tabs to open this attachment.');
			return;
		}
		previewWindow.opener = null;
	}

	try {
		const url = await getAttachmentObjectUrl(link);
		if (previewWindow) {
			previewWindow.location.replace(url);
		} else {
			const download = document.createElement('a');
			download.href = url;
			download.download = link.dataset.filename;
			document.body.appendChild(download);
			download.click();
			download.remove();
		}
	} catch (error) {
		if (previewWindow) previewWindow.close();
		console.error('[Attachments] open failed | error=' + error.message);
		trigger_error(error);
	}
});

window.addEventListener('pagehide', (event) => {
	if (event.persisted) return;
	for (const pendingUrl of attachmentObjectUrls.values()) {
		pendingUrl.then(url => URL.revokeObjectURL(url)).catch(() => {});
	}
	attachmentObjectUrls.clear();
});
