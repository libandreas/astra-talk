// πρώην chat.js

function getStoredWrapperPayloadCount(wrapper) {
	if (!wrapper || typeof wrapper.getAttribute !== 'function') {
		return 0;
	}

	const parsed = parseInt(wrapper.getAttribute('data-payload-count') || '0', 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getWrapperPayloadCount(wrapper) {
	if (!wrapper || !wrapper.classList || !wrapper.classList.contains('message-wrapper')) {
		return 0;
	}

	const explicitCount = getStoredWrapperPayloadCount(wrapper);
	if (explicitCount > 0) {
		return explicitCount;
	}

	return 1;
}

function setWrapperPayloadCount(wrapper, count) {
	if (!wrapper || typeof wrapper.setAttribute !== 'function') {
		return 0;
	}

	const normalizedCount = Math.max(0, parseInt(count, 10) || 0);
	wrapper.setAttribute('data-payload-count', String(normalizedCount));
	return normalizedCount;
}

function incrementWrapperPayloadCount(wrapper, amount = 1) {
	if (!wrapper || amount <= 0) {
		return getStoredWrapperPayloadCount(wrapper);
	}

	const currentCount = getWrapperPayloadCount(wrapper);
	return setWrapperPayloadCount(wrapper, currentCount + amount);
}

function createPayloadTextMessage(role, text) {
	const normalizedText = String(text || '').trim();
	if (!normalizedText) {
		return null;
	}

	return {
		role,
		content: [
			{
				type: 'text',
				text: normalizedText
			}
		]
	};
}


function escapeUserMessagePlainText(text) {
	return String(text || '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#039;');
}

function getToolCommandChipPlainText(chip) {
	const hiddenTextNode = chip.querySelector('[data-chip-plain-text], [hidden], [style*="display: none"], [style*="display:none"]');
	if (hiddenTextNode) {
		return hiddenTextNode.textContent || '';
	}

	const readonlyInput = chip.querySelector('input[readonly]');
	if (readonlyInput) {
		return readonlyInput.value || '';
	}

	return chip.getAttribute('data-display-text') || chip.textContent || '';
}

function convertUserMessageInputToPlainTextHtml(content) {
	const container = document.createElement('div');
	container.innerHTML = String(content || '');
	function renderNode(node) {
		if (node.nodeType === Node.TEXT_NODE) return escapeUserMessagePlainText(node.textContent);
		if (node.nodeType !== Node.ELEMENT_NODE) return '';
		if (node.matches('span.tool-command-tag[data-tool="read_attachment"]')) {
			const link = document.createElement('a');
			link.className = 'tool-command-tag file-attachment-link';
			link.href = '#';
			link.dataset.attachmentId = node.getAttribute('data-attachment-id');
			for (const key of ['path', 'filename', 'type', 'timestamp', 'size', 'kind', 'language']) {
				if (node.dataset[key] !== undefined) link.dataset[key] = node.dataset[key];
			}
			link.dataset.sessionId = activeChatSessionId;
			link.dataset.fileReady = 'false';
			link.textContent = getToolCommandChipPlainText(node);
			return link.outerHTML;
		}
		if (node.tagName === 'BR') return '<br>';
		const text = Array.from(node.childNodes, renderNode).join('');
		return text + (['DIV', 'P'].includes(node.tagName) ? '<br>' : '');
	}
	return Array.from(container.childNodes, renderNode).join('');
}

customElements.define('transcription-audio', class extends HTMLElement {
	connectedCallback() {
		const player = document.createElement('audio');
		player.controls = true;
		player.preload = 'none';
		player.inert = true;
		player.setAttribute('aria-label', 'Message recording');
		this.replaceChildren(player);
		this.loadRecording();
	}
	async loadRecording() {
		const player = this.firstChild;
		if (!player || this.recordingFile) return;
		const { channel, message, extension } = this.dataset;
		if (!isValidChatSessionId(channel) || !/^[a-f\d-]{36}$/i.test(message) || !['webm', 'ogg', 'm4a', 'wav'].includes(extension)) return;
		try {
			const audio = await getStorageData(`.skia/transcription/${channelFileId(channel)}/${message}.${extension}`);
			if (!(audio instanceof Blob) || !this.isConnected || this.firstChild !== player || this.recordingFile) return;
			const types = { webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav' };
			this.recordingFile = new File([audio], `recording-${message}.${extension}`, { type: types[extension] });
			this.audioUrl = URL.createObjectURL(this.recordingFile);
			player.src = this.audioUrl;
			player.inert = false;
		} catch (error) {
			console.warn(`[Audio] Could not load recording: ${error.message}`);
		}
	}
	disconnectedCallback() {
		if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
		this.audioUrl = '';
		this.recordingFile = null;
	}
});

document.addEventListener('channel-file-saved', ({ detail }) => {
	for (const audio of document.querySelectorAll('transcription-audio[data-message]')) {
		const { channel, message, extension } = audio.dataset;
		if (detail.path === `.skia/transcription/${channelFileId(channel)}/${message}.${extension}`) audio.loadRecording();
	}
});

const chatDayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const chatTimeFormat = new Intl.DateTimeFormat('en-GB', {
	hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function renderMapMessagePreview(message) {
	const content = Array.isArray(message.content)
		? message.content.map(part => part.attachment?.name || part.text || '').join('')
		: message.content;
	const row = renderChatMessage({ ...message, content, dayStart: undefined }, activeChatSessionId, undefined, undefined, true);
	row.classList.add('live-speech-message');
	row.querySelector('transcription-audio').remove();
	return row;
}

function renderChatMessage(message, channelId = activeChatSessionId, self, sourceMessages, mapPreview = false) {
	const wrapper = document.createElement('div');
	wrapper.className = 'message-wrapper';
	if (message.dayStart) {
		const date = document.createElement('time');
		date.className = 'chat-day-label';
		date.dateTime = message.dayStart;
		date.textContent = chatDayFormat.format(new Date(message.sentAt));
		wrapper.append(date);
	}
	wrapper.dataset.payloadCount = '1';
	if (message.id) wrapper.dataset.messageId = message.id;
	if (message.role === 'membership' || message.role === 'location-sharing') {
		wrapper.classList.add('membership-event');
		const time = chatTimeFormat.format(new Date(message.sentAt));
		const line = document.createElement('small');
		const eventText = document.createElement('span');
		const actor = message.actorName || message.actorPeerId;
		const member = message.displayName || message.peerId;
		const description = message.role === 'location-sharing' ? `${member} ${message.action === 'enabled' ? 'started' : 'stopped'} sharing location`
			: message.action === 'created' ? `${actor} created the channel “${channelId}”`
			: message.action === 'joined' ? `${actor} added ${member}`
			: `${actor} removed ${member}`;
		if (message.action === 'blocked' || message.action === 'unblocked') {
			const profile = document.createElement('a');
			profile.href = '#member-profile';
			profile.onclick = event => {
				event.preventDefault();
				openMemberProfile(message.peerId, channelId);
			};
			profile.textContent = member;
			eventText.append(actor + ' ' + message.action + ' ', profile);
		} else {
			eventText.textContent = description;
		}
		const eventTime = document.createElement('time');
		eventTime.dateTime = message.sentAt;
		eventTime.textContent = time;
		line.className = 'chat-timestamp-row';
		line.append(eventText, eventTime);
		wrapper.append(line);
		return wrapper;
	}
	const block = document.createElement('div');
	const assistant = message.role === 'assistant';
	block.className = assistant ? 'message ai-message' : 'message user-message';
	const marked = message.highlightHistory?.at(-1)?.action === 'highlight';
	block.classList.toggle('highlighted-message', marked);
	const header = document.createElement('div');
	header.className = 'model-name';
	header.textContent = message.displayName || message.peerId || (assistant ? 'Assistant' : 'User');
	const sentAt = new Date(message.sentAt);
	if (message.sentAt && Number.isFinite(sentAt.getTime())) {
		const time = document.createElement('time');
		time.dateTime = sentAt.toISOString();
		time.textContent = chatTimeFormat.format(sentAt);
		header.classList.add('chat-timestamp-row');
		header.append(time);
	}
	const position = message.position;
	const actions = document.createElement('span');
	actions.className = 'message-actions';
	if (sourceMessages && message.role === 'user') {
		const highlight = document.createElement('button');
		highlight.type = 'button';
		highlight.textContent = '🖍️';
		highlight.title = marked ? 'Remove highlight' : 'Highlight';
		highlight.setAttribute('aria-pressed', String(marked));
		highlight.setAttribute('aria-label', highlight.title);
		highlight.onclick = async () => {
			highlight.disabled = true;
			try {
			const actorName = (await readPersonalProfile(channelId)).displayName || self;
				const { added } = await syncConversation(channelId, [], history => {
					const current = history.find(entry => entry.id === message.id);
					if (!current || current.deleted) return [];
					const last = current.highlightHistory?.at(-1);
					const event = {
						id: crypto.randomUUID(), actorPeerId: self, actorName,
						sentAt: new Date(Math.max(Date.now(), last ? Date.parse(last.sentAt) + 1 : 0)).toISOString(),
						action: last?.action === 'highlight' ? 'unhighlight' : 'highlight'
					};
					return [{ ...current, highlightHistory: [event] }];
				});
				if (added.length) document.dispatchEvent(new CustomEvent('send-group-message', {
					detail: { type: 'history-merge', today: channelId, messages: added }
				}));
				if (activeChatSessionId === channelId) await reloadChatFromStorage();
			} catch (error) {
				trigger_error(error);
			} finally {
				highlight.disabled = false;
			}
		};
		actions.append(highlight);
		const remove = document.createElement('button');
		remove.type = 'button';
		remove.textContent = '❌';
		remove.disabled = !self || !sourceMessages.every(entry => entry.peerId === self && entry.role === 'user');
		remove.title = remove.disabled ? 'Only the sender can delete this message.' : 'Delete message';
		remove.setAttribute('aria-label', remove.title);
		if (!remove.disabled) {
			remove.onclick = async () => {
				if (!window.confirm(`Are you sure you want to delete the message from ${message.displayName || self}, sent on ${sentAt.toLocaleString()}? This action is permanent.`)) return;
				remove.disabled = true;
				try {
					const deletedAt = new Date().toISOString();
					const records = sourceMessages.map(({ id, role, peerId, sentAt }) => ({
						id, role, peerId, sentAt, deleted: true, deletedAt, deletedBy: self, content: '***'
					}));
					const { added } = await syncConversation(channelId, records);
					if (added.length) {
						const packet = { type: 'history-merge', today: channelId, messages: added };
						document.dispatchEvent(new CustomEvent('send-group-message', { detail: packet }));
					}
					if (channelId === activeChatSessionId) await reloadChatFromStorage();
				} catch (error) {
					remove.disabled = false;
					trigger_error(error);
				}
			};
		}
		actions.append(remove);
	}
	if (Number.isFinite(position?.latitude) && Number.isFinite(position.longitude)) {
		const mapLink = document.createElement('a');
		mapLink.className = 'message-location';
		mapLink.href = 'https://www.google.com/maps/search/?' + new URLSearchParams({
			api: '1',
			query: `${position.latitude},${position.longitude}`
		});
		mapLink.target = '_blank';
		mapLink.rel = 'noopener';
		mapLink.textContent = '📍';
		mapLink.title = `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`;
		mapLink.setAttribute('aria-label', 'Open location on map: ' + mapLink.title);
		actions.insertBefore(mapLink, actions.children[1] || null);
	} else if (message.role === 'user') {
		const pin = document.createElement('button');
		pin.type = 'button';
		pin.className = 'message-location';
		pin.textContent = '📍';
		pin.title = 'Location unavailable';
		pin.setAttribute('aria-label', pin.title);
		pin.disabled = true;
		actions.insertBefore(pin, actions.children[1] || null);
	}
	const body = document.createElement('div');
	body.className = assistant ? 'ai-content' : 'user-content';
	const paragraph = document.createElement('p');
	paragraph.style.whiteSpace = 'pre-wrap';
	const parts = message.audioExtension
		? [{ text: message.transcriptionHistory?.at(-1)?.text }]
		: Array.isArray(message.content) ? message.content : [{ text: message.content }];
	const photoLinks = [];
	for (const part of parts) {
		const file = part.attachment;
		if (!file || typeof file.path !== 'string' ||
			!file.path.startsWith(`.skia/attach/${channelId}-`) || !/^\.skia\/attach\/\d{14}-[\da-f-]{36}-\d+\.[a-z0-9]+$/i.test(file.path)) {
			paragraph.append(document.createTextNode(part.text || ''));
			continue;
		}
		const link = document.createElement('a');
		link.className = 'chat-attachment file-attachment-link';
		link.href = '#';
		link.setAttribute('aria-label', file.name);
		Object.assign(link.dataset, { attachmentId: file.id, path: file.path, filename: file.name,
			type: file.mimeType, timestamp: file.lastModified, size: file.size, kind: file.kind,
			language: file.language || 'plaintext', sessionId: channelId, fileReady: 'true',
			preview: String(file.kind !== 'file' || file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.name)) });
		body.append(link);
		if (file.kind === 'image' || file.mimeType?.startsWith('image/')) photoLinks.push(link);
	}
	if (paragraph.textContent.trim() || message.audioExtension) body.append(paragraph);
	const audio = document.createElement('transcription-audio');
	if (message.audioExtension) {
		audio.dataset.channel = channelId;
		audio.dataset.message = message.id;
		audio.dataset.extension = message.audioExtension;
	}
	block.append(header, body, audio);
	if (!mapPreview && actions.childElementCount) {
		for (const action of actions.children) {
			const caption = document.createElement('small');
			caption.textContent = action.classList.contains('message-location') ? 'Location'
				: action.hasAttribute('aria-pressed') ? 'Highlight' : 'Delete';
			action.append(caption);
		}
		const share = document.createElement('button');
		share.type = 'button';
		share.textContent = '📤';
		share.setAttribute('aria-label', 'Share');
		const shareCaption = document.createElement('small');
		shareCaption.textContent = 'Share';
		share.append(shareCaption);
		share.disabled = typeof navigator.share !== 'function';
		share.title = share.disabled ? 'This browser does not support sharing.' : 'Share';
		const sender = header.firstChild.textContent;
		let shareTextOnly = false;
		let photos = [];
		let photoRequest = 0;
		share.onclick = async () => {
			const details = [sender, message.role, header.querySelector('time')?.textContent].filter(Boolean).join(' · ');
			const text = [details, paragraph.textContent.trim()].filter(Boolean).join('\n');
			const files = audio.recordingFile ? [...photos, audio.recordingFile] : photos;
			try {
				if (!shareTextOnly && files.length && navigator.canShare?.({ text, files })) {
					try {
						await navigator.share({ text, files });
						return;
					} catch (error) {
						if (error.name === 'AbortError') return;
						shareTextOnly = true;
						if (navigator.userActivation && !navigator.userActivation.isActive) {
							trigger_error(formatOriginalError(error) + '\nSelect Share again to send the text.');
							return;
						}
					}
				}
				await navigator.share({ text });
				shareTextOnly = false;
			} catch (error) {
				if (error.name !== 'AbortError') trigger_error(error);
			}
		};
		actions.append(share);
		const panel = document.createElement('div');
		panel.className = 'message-action-panel';
		panel.inert = true;
		panel.append(actions);
		block.append(panel);
		const toggle = document.createElement('button');
		toggle.type = 'button';
		toggle.className = 'message-action-toggle';
		toggle.textContent = header.firstChild.textContent;
		toggle.setAttribute('aria-expanded', 'false');
		header.firstChild.replaceWith(toggle);
		toggle.onclick = async () => {
			panel.inert = !panel.inert;
			toggle.setAttribute('aria-expanded', String(!panel.inert));
			const request = ++photoRequest;
			photos = [];
			if (panel.inert || !photoLinks.length || !navigator.canShare) return;
			share.disabled = true;
			const results = await Promise.allSettled(photoLinks.map(async link => {
				const blob = await readAttachmentBlob(link);
				return new File([blob], link.dataset.filename, { type: blob.type });
			}));
			if (request !== photoRequest) return;
			photos = results.filter(result => result.status === 'fulfilled').map(result => result.value);
			share.disabled = typeof navigator.share !== 'function';
		};
	}
	wrapper.append(block);
	return wrapper;
}

async function handlePreChatSubmit({ userInput, position }) {
	const container = document.createElement('div');
	container.innerHTML = convertUserMessageInputToPlainTextHtml(userInput.innerHTML);
	const content = [];
	for (const node of container.childNodes) {
		if (node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR') {
			content.push({ type: 'text', text: node.nodeName === 'BR' ? '\n' : node.textContent });
		} else if (node.matches('a.file-attachment-link')) {
			const data = node.dataset;
			content.push({ type: 'attachment', attachment: {
				id: data.attachmentId || crypto.randomUUID(), path: data.path, name: data.filename,
				kind: data.kind, mimeType: data.type, size: Number(data.size), lastModified: Number(data.timestamp),
				language: data.language || 'plaintext'
			} });
		}
	}
	if (!content.some(part => part.type === 'attachment' || part.text.trim())) return;
	const sessionId = await ensureActiveChatSession();
	if (!sessionId) return;
	await ensureChannelLicense(sessionId);
	if (activeChatSessionId !== sessionId) return;
	await sendChannelContent(sessionId, content, undefined, position);
	userInput.replaceChildren();
	userInput.dispatchEvent(new Event('input'));
	await setStorageData('.skia/input.htm', '');
	syncUserInputPlaceholderState(userInput);
}

async function sendChannelContent(sessionId, content, sentAt, position) {
	const peerId = await localPeerId;
	const messageId = crypto.randomUUID();
	let attachmentNumber = 0;
	const draftPaths = [];
	for (const part of content) {
		const file = part.attachment;
		if (!file) continue;
		attachmentNumber++;
		const oldPath = file.path;
		const isDraft = /^\.skia\/attach\/draft-[\da-f-]{36}$/i.test(oldPath);
		if (!part.blob && !isDraft && !/^\.skia\/attach\/\d{14}-[\da-f-]{36}-\d+\.[a-z0-9]+$/i.test(oldPath)) {
			throw new Error('Invalid attachment path.');
		}
		const blob = part.blob ?? await getStorageData(oldPath, { as: 'blob' });
		delete part.blob;
		if (!(blob instanceof Blob)) throw new Error('Please attach the file again.');
		const extension = file.name.match(/\.([a-z0-9]+)$/i)?.[1] || 'bin';
		file.path = `.skia/attach/${channelFileId(sessionId)}-${messageId}-${attachmentNumber}.${extension}`;
		await setStorageData(file.path, blob);
		file.size = blob.size;
		file.sha256 = await fileDigest(blob);
		if (isDraft) draftPaths.push(oldPath);
	}
	const message = { id: messageId, role: 'user', sentAt, position,
		peerId, ...await readPersonalProfile(sessionId), content };
	await deliverGroupMessage({ type: 'new-group-message', today: sessionId, message }, 'local');
	for (const path of new Set(draftPaths)) await removeStorageData(path);
	return message;
}

let isChatSaving = false;

async function handleChatSubmit() {
	const input = document.getElementById('user-input');
	if (isChatSaving || isUserInputEffectivelyEmpty(input)) return;

	isChatSaving = true;
	update_chat_loading(true);
	try {
		const position = await getSharedPosition();
		await handlePreChatSubmit({ userInput: input, position });
		console.log(`[Chat] saved | sessionId=[private]`);
	} catch (error) {
		console.error(`[Chat] save failed | error=${error.message}`);
		trigger_error(error);
	} finally {
		isChatSaving = false;
		update_chat_loading(false);
		document.dispatchEvent(new Event('chat-done'));
	}
}

window.handleChatSubmit = handleChatSubmit;

function convertUndoMessageContentToComposerHtml(content) {
	const tempDiv = document.createElement('div');
	tempDiv.innerHTML = String(content || '').replace(/<br\s*\/?>/gi, '\n');
	function renderNode(node) {
		if (node.nodeType === Node.TEXT_NODE) {
			return escapeUserMessagePlainText(node.textContent).replace(/\n/g, '<br>');
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return '';
		if (node.matches('a.file-attachment-link[data-path]')) {
			const chip = document.createElement('span');
			chip.className = 'tool-command-tag';
			chip.contentEditable = 'false';
			chip.dataset.tool = 'read_attachment';
			for (const key of ['attachmentId', 'path', 'filename', 'type', 'timestamp', 'size', 'kind', 'language']) {
				if (node.dataset[key] !== undefined) chip.dataset[key] = node.dataset[key];
			}
			return chip.outerHTML;
		}
		const text = Array.from(node.childNodes, renderNode).join('');
		return text + (['DIV', 'P'].includes(node.tagName) ? '<br>' : '');
	}
	return Array.from(tempDiv.childNodes, renderNode).join('');
}

function placeCaretAtEnd(element) {
	if (!element || !window.getSelection || !document.createRange) {
		return;
	}

	const range = document.createRange();
	const selection = window.getSelection();
	range.selectNodeContents(element);
	range.collapse(false);
	selection.removeAllRanges();
	selection.addRange(range);
}

async function handleUndoLinkClick(link) {
	if (isChatSaving) return;
	const chatContainer = document.getElementById('chat-container');
	const userInput = document.getElementById('user-input');
	const messageWrapper = link ? link.closest('.message-wrapper') : null;

	if (!chatContainer || !userInput || !messageWrapper || !messageWrapper.querySelector('.user-message')) {
		return;
	}

	const userContent = messageWrapper.querySelector('.user-content');
	const messageContent = userContent ? userContent.innerHTML : '';
	const composerHtml = convertUndoMessageContentToComposerHtml(messageContent);

	userInput.innerHTML = composerHtml;
	numberAttachmentChips(userInput);
	await setStorageData('.skia/input.htm', userInput.innerHTML);

	syncUserInputPlaceholderState(userInput);
	if (typeof resizeTextarea3 === 'function') {
		resizeTextarea3();
	}

	const wrappers = Array.from(chatContainer.querySelectorAll('.message-wrapper'));
	const startIndex = wrappers.indexOf(messageWrapper);
	if (startIndex >= 0) {
		await removeRenderedChatRows(wrappers.slice(startIndex));

		wrappers.slice(startIndex).forEach(wrapper => wrapper.remove());
	}


	document.dispatchEvent(new Event('chat-done'));
}

async function removeRenderedChatRows(rows) {
	const ids = new Set(rows.flatMap(row => renderedMessageIds.get(row) || [row.dataset.messageId]));
	const key = await getActiveChatJsonStorageKey();
	await navigator.locks.request(key, async () => {
		const stored = await getStorageData(key);
		const history = await identifyHistoryMessages(typeof stored === 'string' ? JSON.parse(stored) : stored || []);
		await setStorageData(key, markChatDays(history.filter(entry =>
			entry.role === 'license' || (entry.role === 'membership' && entry.action === 'created') || !ids.has(entry.id))));
	});
}

async function handleCleanLinkClick(link) {
	if (isChatSaving) return;
	const chatContainer = document.getElementById('chat-container');
	const messageWrapper = link ? link.closest('.message-wrapper') : null;

	if (!chatContainer || !messageWrapper || !messageWrapper.querySelector('.user-message')) {
		return;
	}

	const wrappers = Array.from(chatContainer.querySelectorAll('.message-wrapper'));
	const currentIndex = wrappers.indexOf(messageWrapper);
	if (currentIndex <= 0) {
		return;
	}

	await removeRenderedChatRows(wrappers.slice(0, currentIndex));

	wrappers.slice(0, currentIndex).forEach(wrapper => wrapper.remove());


	document.dispatchEvent(new Event('chat-done'));
}

function setupChatEventListeners() {

	const submitButton = document.getElementById("send-button");
	const userInput = document.getElementById("user-input");

	// Named handler functions so we can properly remove them
	const handleButtonClick = async function (event) {
		event.preventDefault();		handleChatSubmit({ source: 'button' });
	};

	const handleInputKeydown = async function (event) {
		if (event.key !== 'Enter') {
			return;
		}

		event.preventDefault();

		handleChatSubmit({ source: 'keyboard' });
	};

	const handleChatContainerClick = function (event) {
		const undoLink = event.target.closest ? event.target.closest('.undo-link') : null;
		if (undoLink) {
			event.preventDefault();
			event.stopPropagation();
			handleUndoLinkClick(undoLink).catch(error => {
				console.error('[Chat] Failed to undo message:', error?.message || error);
			});
			return;
		}

		const cleanLink = event.target.closest ? event.target.closest('.break-link') : null;
		if (!cleanLink) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		handleCleanLinkClick(cleanLink).catch(error => {
			console.error('[Chat] Failed to clean previous messages:', error?.message || error);
		});
	};

	// Remove any existing listeners first to prevent duplicates
	// Store references to handlers on the elements themselves
	if (submitButton) {
		// Remove old listener if it exists
		if (submitButton._chatClickHandler) {
			submitButton.removeEventListener('click', submitButton._chatClickHandler);
		}
		// Add new listener and store reference
		submitButton._chatClickHandler = handleButtonClick;
		submitButton.addEventListener("click", handleButtonClick);
	}

	// Add a keypress event listener to the input field
	if (userInput) {
		// Remove old listener if it exists
		if (userInput._chatKeydownHandler) {
			userInput.removeEventListener('keydown', userInput._chatKeydownHandler);
		}
		// Add new listener and store reference
		userInput._chatKeydownHandler = handleInputKeydown;
		userInput.addEventListener("keydown", handleInputKeydown);
	}

	const chatContainer = document.getElementById('chat-container');
	if (chatContainer) {
		if (chatContainer._undoLinkClickHandler) {
			chatContainer.removeEventListener('click', chatContainer._undoLinkClickHandler);
		}
		chatContainer._undoLinkClickHandler = handleChatContainerClick;
		chatContainer.addEventListener('click', handleChatContainerClick);
	}
}

// On window load done
document.addEventListener("DOMContentLoaded", function () {
	setupChatEventListeners();
	document.getElementById('chat-form').addEventListener('submit', (event) => {
		event.preventDefault();
		handleChatSubmit();
	});

});
