/////////////////////// GENERIC /////////////////////////

let chatRenderVersion = 0;
let renderedChannel = null;
let scrollAfterSendChannel = null;
const renderedMessageKeys = new WeakMap();
const renderedMessageIds = new WeakMap();

document.addEventListener('play', event => {
	const audio = event.target.closest?.('transcription-audio');
	if (!audio) return;
	const { message, engine, source, state } = audio.dataset;
	console.info(`[Transcription] Playback | message=${message} | engine=${engine} | source=${source} | state=${state} | selected=${selectedTranscriptionEngine()}`);
}, true);

const chatLatinLetters = {
	α:'a', β:'v', γ:'g', δ:'d', ε:'e', ζ:'z', η:'i', θ:'th', ι:'i', κ:'k',
	λ:'l', μ:'m', ν:'n', ξ:'ks', ο:'o', π:'p', ρ:'r', σ:'s', ς:'s', τ:'t',
	υ:'y', φ:'f', χ:'ch', ψ:'ps', ω:'o',
	а:'a', б:'b', в:'v', г:'g', ґ:'g', д:'d', е:'e', є:'ye', ё:'yo', ж:'zh',
	з:'z', и:'i', і:'i', ї:'yi', й:'y', к:'k', л:'l', м:'m', н:'n', о:'o',
	п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'kh', ц:'ts', ч:'ch', ш:'sh',
	щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya',
	ß:'ss', æ:'ae', œ:'oe', ø:'o', ł:'l', đ:'d', ð:'d', þ:'th', ı:'i'
};

function conversationSearchKeys(text) {
	const original = text.normalize('NFKC').toLowerCase();
	const folded = original.normalize('NFD').replace(/(\p{Script=Latin}|\p{Script=Greek})\p{M}+/gu, '$1').normalize('NFC');
	const latin = Array.from(folded, letter => chatLatinLetters[letter] ?? letter).join('');
	const greeklish = latin.replace(/ou/g, 'u').replace(/ei|oi|y/g, 'i')
		.replace(/ai/g, 'e').replace(/ch|kh/g, 'h');
	return [folded, latin, greeklish.replace(/x/g, 'h'), greeklish.replace(/x/g, 'ks')];
}
let receivedPreviewTimer;

function showReceivedMessagePreview(channelId, message, photoUrl) {
	if (channelId !== activeChatSessionId || document.documentElement.dataset.inputMode !== 'speech') return;
	const chat = document.getElementById('chat-container');
	document.getElementById('received-message-preview')?.remove();
	const preview = renderMapMessagePreview(message);
	preview.id = 'received-message-preview';
	preview.setAttribute('role', 'status');
	chat.before(preview);
	clearTimeout(receivedPreviewTimer);
	function startPreviewTimer() {
		if (preview.isConnected) receivedPreviewTimer = setTimeout(() => preview.remove(), 1000);
	}
	if (photoUrl) {
		const photo = new Image();
		photo.alt = message.content[0].attachment.name;
		photo.onload = photo.onerror = startPreviewTimer;
		preview.querySelector('.user-content').replaceChildren(photo);
		photo.src = photoUrl;
	} else {
		startPreviewTimer();
	}
}

document.addEventListener('active-group-changed', () => document.getElementById('received-message-preview')?.remove());


async function reloadChatFromStorage(receivedMessageId = null, sentHere = false) {
	const version = ++chatRenderVersion;
	const sessionId = activeChatSessionId;
	if (sentHere) scrollAfterSendChannel = sessionId;
	const stored = sessionId ? await getStorageData(getChatSessionJsonStorageKey(sessionId)) : [];
	const history = await identifyHistoryMessages(typeof stored === 'string' ? JSON.parse(stored) : stored ?? []);
	const messages = markChatDays(history.filter(message => !message.deleted && message.role !== 'profile' && message.role !== 'position'));
	const self = await localPeerId;
	if (receivedMessageId && sessionId === activeChatSessionId) {
		const received = messages.find(entry => entry.id === receivedMessageId && entry.role === 'user');
		if (received) showReceivedMessagePreview(sessionId, received);
	}

	if (sessionId !== activeChatSessionId || version !== chatRenderVersion) return;
	if (scrollAfterSendChannel === sessionId && sessionId) followChatEnd = true;
	scrollAfterSendChannel = null;
	const chat = document.getElementById('chat-container');
	const existing = new Map();
	if (renderedChannel === sessionId) {
		for (const row of chat.children) {
			const key = renderedMessageKeys.get(row);
			if (!existing.has(key)) existing.set(key, []);
			existing.get(key).push(row);
		}
	}
	const rows = [];
	for (let i = 0; i < messages.length; i++) {
		const message = messages[i];
		const sourceMessages = [message];
		const attachments = [];
		while (!message.attachment && messages[i + 1]?.attachment &&
			(!message.attachmentIds || message.attachmentIds.includes(messages[i + 1].attachment.id))) {
			attachments.push(messages[++i].attachment);
			sourceMessages.push(messages[i]);
		}
		const files = message.attachment ? [message.attachment] : attachments;
		let entry = message;
		if (files.length) {
			const content = message.attachment ? [] : Array.isArray(message.content) ? [...message.content] : [{ text: message.content }];
			for (const file of files) content.push({ type: 'attachment', text: file.name, attachment: file });
			entry = { ...message, content };
		}
		// Keep the audio player mounted while the transcript changes.
		const key = JSON.stringify(entry.audioExtension ? { ...entry, transcriptionHistory: undefined } : entry);
		const row = existing.get(key)?.shift() || renderChatMessage(entry, sessionId, self, sourceMessages);
		const attempt = entry.audioExtension ? entry.transcriptionHistory?.at(-1) : null;
		const transcript = entry.audioExtension ? attempt?.text || '' : null;
		if (transcript !== null) {
			const audio = row.querySelector('transcription-audio');
			if (audio) {
				audio.dataset.engine = attempt?.engine ?? 'unknown';
				audio.dataset.source = !attempt?.peerId ? 'unknown' : attempt.peerId === self ? 'local' : 'peer';
				audio.dataset.state = attempt?.state ?? 'unknown';
			}
			const paragraph = row.querySelector('.user-content > p');
			if (paragraph && paragraph.textContent !== transcript) {
				paragraph.textContent = transcript;
				row.removeAttribute('data-search-text');
			}
		}
		if (!row.hasAttribute('data-search-text')) {
			const content = transcript ?? (Array.isArray(entry.content)
				? entry.content.map(part => part.text || part.attachment?.name).join(' ')
				: entry.content);
			const header = row.querySelector('.model-name, small.chat-timestamp-row');
			const text = [entry.displayName, entry.role, entry.vehicle, header?.textContent,
				row.querySelector('.chat-timestamp-row time')?.textContent, content].filter(Boolean).join(' ');
			row.dataset.searchText = conversationSearchKeys(text).join('\n');
		}
		renderedMessageKeys.set(row, key);
		renderedMessageIds.set(row, sourceMessages.map(source => source.id));
		row.dataset.payloadCount = String(1 + attachments.length);
		rows.push(row);
	}
	const retained = new Set(rows);
	for (const row of Array.from(chat.children)) {
		if (!retained.has(row)) row.remove();
	}
	let next = chat.firstElementChild;
	for (const row of rows) {
		if (row !== next) chat.insertBefore(row, next);
		next = row.nextElementSibling;
	}
	renderedChannel = sessionId;
	document.getElementById('start-container').hidden = rows.length > 0;
	document.dispatchEvent(new Event('chat-done'));
	syncChatContainerBottomSpacing();
	followChatIfNeeded();
}

// Start the webview ui for all cases web + chrome extension
document.addEventListener("DOMContentLoaded", async function () {
	try {
		await ensureActiveChatSession();
		await reloadChatFromStorage();
		await reloadUserInputFromStorage();
		await renderChatHistory();
	} catch (error) {
		trigger_error(error);
	}

});
