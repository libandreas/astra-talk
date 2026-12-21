const MAX_ATTACHMENT_BYTES = 3_000_000;
function numberAttachmentChips(composer) {
	const chips = composer.querySelectorAll('[data-tool="read_attachment"]');
	chips.forEach((chip, index) => {
		const label = 'Attachment-' + (index + 1);
		if (chip.textContent !== label) chip.textContent = label;
		chip.dataset.displayText = label;
	});
}
let cameraPopup = null;
let cameraPopupMode = '';

window.onCameraPhoto = async ({ dataUrl, mimeType, capturedAt }) => {
	if (isChatSaving) throw new Error('A message is being sent. Please try again.');
	isChatSaving = true;
	try {
		const sentAt = capturedAt;
		const sessionId = await ensureActiveChatSession();
		if (!sessionId) return;
		const position = await getSharedPosition(sessionId);
		if (!await checkChannelTrial(sessionId)) throw new Error('The photo could not be sent. Check the license status in settings.');
		const blob = await (await fetch(dataUrl)).blob();
		const photo = new File([blob], `camera-${Date.now()}.jpg`, { type: mimeType });
		const prepared = await prepareInlineFileTransfer(photo);
		const message = await sendChannelContent(sessionId, [{ type: 'attachment', blob: prepared.blob, attachment: {
			id: prepared.id, name: photo.name, kind: 'image',
			mimeType: prepared.type, size: prepared.size, lastModified: photo.lastModified
		} }], sentAt, position);
		document.dispatchEvent(new CustomEvent('camera-photo-sent', { detail: sessionId }));
		if (document.documentElement.dataset.inputMode === 'speech') {
			cameraPopup.addEventListener('pagehide', () => {
				requestAnimationFrame(() => showReceivedMessagePreview(sessionId, message, dataUrl));
			}, { once: true });
		}
	} finally {
		isChatSaving = false;
	}
};

const ATTACHMENT_TEXT_LANGUAGES = {
	php: 'php', phtml: 'php', js: 'javascript', mjs: 'javascript', cjs: 'javascript',
	ts: 'typescript', jsx: 'javascript', tsx: 'typescript', py: 'python',
	html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', css: 'css', scss: 'scss',
	json: 'json', yaml: 'yaml', yml: 'yaml', sh: 'bash', bash: 'bash',
	sql: 'sql', java: 'java', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp',
	go: 'go', rs: 'rust', rb: 'ruby', txt: 'plaintext', log: 'plaintext',
	md: 'plaintext', csv: 'plaintext', tsv: 'plaintext', ini: 'ini', env: 'plaintext'
};
const ATTACHMENT_IMAGE_TYPES = {
	png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
	webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon'
};

async function prepareInlineFileTransfer(file) {
	const extension = file.name.split('.').pop().toLowerCase();
	const imageType = Object.values(ATTACHMENT_IMAGE_TYPES).includes(file.type)
		? file.type : ATTACHMENT_IMAGE_TYPES[extension];
	let workingFile = file;
	if (imageType) {
		workingFile = await imageCompression(new File([file], file.name, {
			type: imageType, lastModified: file.lastModified
		}), {
			maxWidthOrHeight: 1024,
			maxSizeMB: MAX_ATTACHMENT_BYTES / (1024 * 1024),
			useWebWorker: false,
			initialQuality: 0.92
		});
	}
	if (workingFile.size > MAX_ATTACHMENT_BYTES) {
		throw new Error(file.name + ': maximum file size is 3 MB.');
	}
	const id = crypto.randomUUID();
	let kind = imageType ? 'image' : 'file';
	const language = ATTACHMENT_TEXT_LANGUAGES[extension];
	if (!imageType && (language || file.type.startsWith('text/') ||
		['application/json', 'application/xml', 'application/javascript'].includes(file.type))) {
		try {
			const text = new TextDecoder('utf-8', { fatal: true }).decode(await workingFile.arrayBuffer());
			if (!text.includes('\u0000')) kind = 'text';
		} catch (error) {
			if (!(error instanceof TypeError)) throw error;
		}
	}
	return {
		id,
		blob: workingFile,
		timestamp: file.lastModified,
		type: workingFile.type || 'application/octet-stream',
		size: workingFile.size,
		kind,
		language: language || 'plaintext'
	};
}


async function attachFilesToComposer(files) {
	const userInput = document.getElementById('user-input');
	let attachedCount = 0;
	for (const file of files) {
		try {
			const prepared = await prepareInlineFileTransfer(file);
			prepared.generatedPath = '.skia/attach/draft-' + prepared.id;
			await setStorageData(prepared.generatedPath, prepared.blob);
			const chip = document.createElement('span');
			chip.className = 'tool-command-tag';
			chip.contentEditable = 'false';
			chip.setAttribute('data-tool', 'read_attachment');
			chip.setAttribute('data-path', prepared.generatedPath);
			chip.setAttribute('data-attachment-id', prepared.id);
			chip.setAttribute('data-filename', file.name);
			chip.setAttribute('data-type', prepared.type);
			chip.setAttribute('data-timestamp', prepared.timestamp);
			chip.setAttribute('data-size', prepared.size);
			chip.setAttribute('data-kind', prepared.kind);
			chip.setAttribute('data-language', prepared.language);
			if (isUserInputEffectivelyEmpty(userInput)) userInput.replaceChildren();
			userInput.append(document.createTextNode(' '), chip, document.createTextNode(' '));
			userInput.dispatchEvent(new Event('input', { bubbles: true }));
			attachedCount++;
		} catch (error) {
			console.error(`[Attachments] read failed | filename=${file.name} | error=${error.message}`);
			trigger_error(error);
		}
	}
	if (attachedCount) {
		userInput.focus({ preventScroll: true });
		placeCaretAtEnd(userInput);
		userInput.dispatchEvent(new Event('attachments-added'));
		followChatEnd = true;
		syncChatContainerBottomSpacing();
		followChatIfNeeded();
	}
	return attachedCount;
}

document.addEventListener('DOMContentLoaded', () => {
	document.querySelectorAll('#camera-button, #connect-camera-button').forEach(button => {
		button.addEventListener('click', () => {
			const url = button.id === 'connect-camera-button' ? 'camera-5.html?qr-mode=yes' : 'camera-5.html';
			if (cameraPopup && !cameraPopup.closed) {
				if (cameraPopupMode !== url) cameraPopup.location.replace(url);
				cameraPopupMode = url;
				cameraPopup.focus();
				return;
			}
			cameraPopupMode = url;
			cameraPopup = window.open(url, '_blank', 'popup,width=720,height=640');
			if (!cameraPopup) trigger_error('The camera popup was blocked. Allow popups and try again.');
		});
	});

	const fileInput = document.getElementById('file-input-attachment');
	const chatBody = document.getElementById('chat-body');
	const dropScreen = document.getElementById('drop-screen');

	fileInput.addEventListener('change', async () => {
		const files = Array.from(fileInput.files);
		fileInput.value = '';
		await attachFilesToComposer(files);
	});

	chatBody.addEventListener('dragenter', (event) => {
		if (!Array.from(event.dataTransfer.types).includes('Files')) return;
		event.preventDefault();
		dropScreen.classList.add('on');
	});
	chatBody.addEventListener('dragover', (event) => {
		if (!Array.from(event.dataTransfer.types).includes('Files')) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = 'copy';
	});
	chatBody.addEventListener('dragleave', (event) => {
		if (!event.relatedTarget || !chatBody.contains(event.relatedTarget)) {
			dropScreen.classList.remove('on');
		}
	});
	chatBody.addEventListener('drop', async (event) => {
		event.preventDefault();
		dropScreen.classList.remove('on');
		const files = Array.from(event.dataTransfer.files);
		if (!files.length) return;
		if (document.documentElement.dataset.inputMode === 'speech') document.getElementById('speech-input-edit').click();
		await attachFilesToComposer(files);
	});
});
