// πρώην chat-history.js
const ACTIVE_CHAT_SESSION_STORAGE_KEY = '.skia/active-channel.txt';
const CHAT_SESSION_STORAGE_VERSION_KEY = '.skia/chat-session-storage-version.htm';
const CHAT_SESSION_STORAGE_VERSION = '1';
const MAX_CHAT_HISTORY_SESSIONS = 50;

let activeChatSessionId = '';
const channelRecords = new Map();
let openingInvitation = Boolean(initialChannelInvitation);

function isValidChatSessionId(key) {
	return channelRecords.has(key);
}

async function chatSessionExists(key) {
	if (!isValidChatSessionId(key)) return false;
	const path = getChatSessionJsonStorageKey(key);
	return getStorageRoute() === 'local' ? await getStorageData(path) != null : hasStoredFile(path);
}

function channelFileId(key) {
	const record = channelRecords.get(key);
	if (!record) throw new Error('Unknown channel.');
	return record.fileId;
}

async function registerChannel(key, createdAt, verifiedAt) {
	const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
	const fileId = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
	const record = { key, fileId, createdAt, verifiedAt };
	channelRecords.set(key, record);
	return record;
}

async function verifyChannelKey(value) {
	const key = normalizeLicenseKeyValue(value);
	if (!key || /^\d{14}$/.test(key)) throw new Error('Enter a valid license key.');
	const status = document.getElementById('license-key-status');
	const previousStatus = status.dataset.licenseStatus;
	const previousText = status.textContent;
	let result;
	try {
		result = await validateLicenseKey(key);
	} finally {
		if (status.dataset.licenseStatus === MSG_MANAGER_LICENSE_STATUS.connecting &&
			previousStatus !== MSG_MANAGER_LICENSE_STATUS.connecting) {
			setLicenseStatus(previousStatus);
			status.textContent = previousText;
		}
	}
	if (!result.valid) throw new Error(result.error || result.status);
	const previous = channelRecords.get(result.key);
	if (previous) previous.verifiedAt = Date.now();
	else await registerChannel(result.key, Date.now(), Date.now());
	return result.key;
}

async function rememberChannel(key) {
	const { fileId, createdAt, verifiedAt } = channelRecords.get(key);
	await setStorageData(`.skia/channels/${fileId}.json`, { key, createdAt, verifiedAt });
}

function setActiveChannelTitle(key) {
	document.getElementById('conversation-title').textContent = key;
	document.getElementById('leave-channel-title').textContent = key || 'channel';
}

function selectChatSession(sessionId) {
	activeChatSessionId = sessionId;
	setActiveChannelTitle(sessionId);
	document.getElementById('active-group-date').textContent = formatChatHistoryDate(sessionId);
	document.dispatchEvent(new CustomEvent('active-group-changed', { detail: sessionId }));
}

async function activateChatSession(sessionId) {
	await rememberChannel(sessionId);
	selectChatSession(sessionId);
	await setStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY, sessionId);
}

async function createFirstChannel(name, licenseKey) {
	if (!name.trim()) throw new Error('Enter your name.');
	await navigator.locks.request('initialize-active-chat-session', async () => {
		if (activeChatSessionId || openingInvitation) return;
		const [existing] = await getStoredChatSessionIds();
		if (existing) return activateChatSession(existing);

		const sessionId = await verifyChannelKey(licenseKey);
		await savePersonalProfile(sessionId, name, '');
		try {
			const creation = await makeMembershipEvent('created', sessionId);
			await rememberChannel(sessionId);
			await setStorageData(getChatSessionJsonStorageKey(sessionId), markChatDays([creation]));
		} catch (error) {
			await removeStorageData(`.skia/channels/${channelFileId(sessionId)}.json`).catch(trigger_error);
			await removeStorageData(`.skia/profile-${channelFileId(sessionId)}.json`).catch(trigger_error);
			channelRecords.delete(sessionId);
			throw error;
		}
		selectChatSession(sessionId);
		document.dispatchEvent(new CustomEvent('channel-storage-created', { detail: sessionId }));
		await setStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY, sessionId);
	});
}

async function initializeActiveChatSession() {
	if (openingInvitation) return '';
	const sessions = await getStoredChatSessionIds();
	const last = await getStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY);
	const storedSessionId = sessions.includes(last) ? last : sessions[0];
	if (storedSessionId) {
		await activateChatSession(storedSessionId);
		await setStorageData(CHAT_SESSION_STORAGE_VERSION_KEY, CHAT_SESSION_STORAGE_VERSION);
		await trimStoredChatSessions();
		console.log(`[ChatHistory] session-restored | sessionId=[private]`);
		return storedSessionId;
	}

	document.dispatchEvent(new Event('channel-required'));
	return '';
}

async function ensureActiveChatSession() {
	if (activeChatSessionId) {
		return activeChatSessionId;
	}

	return navigator.locks.request('initialize-active-chat-session', async () => {
		return activeChatSessionId || initializeActiveChatSession();
	});
}



async function getActiveChatJsonStorageKey() {
	return getChatSessionJsonStorageKey(await ensureActiveChatSession());
}

async function chatSessionHasConversation(sessionId) {
	let payload = await getStorageData(getChatSessionJsonStorageKey(sessionId));
	if (typeof payload === 'string' && payload.trim()) {
		try {
			payload = JSON.parse(payload);
		} catch (error) {
			payload = [];
		}
	}

	return Array.isArray(payload) && payload.some(message => message?.role === 'user' || message?.role === 'assistant' || message?.role === 'membership');
}

async function removeChatSessionStorage(sessionId) {
	if (!isValidChatSessionId(sessionId)) return;
	const historyKey = getChatSessionJsonStorageKey(sessionId);
	await navigator.locks.request(historyKey, async () => {
		await removeChannelAttachments(sessionId);
		await removeStorageData(`.skia/transcription/${channelFileId(sessionId)}`, { recursive: true });
		await removeStorageData(historyKey);
		await removeStorageData(`.skia/channels/${channelFileId(sessionId)}.json`);
		await removeStorageData(`.skia/invitations-${channelFileId(sessionId)}.json`);
	});
	await removeStorageData(`.skia/profile-${channelFileId(sessionId)}.json`);
	const locationKey = `.skia/locations-${channelFileId(sessionId)}.json`;
	await navigator.locks.request(locationKey, () => removeStorageData(locationKey));
}

async function getStoredChatSessionIds() {
	const sessions = [];
	for (const filename of await listStoredFileNames('.skia/channels')) {
		if (!/^[a-f0-9]{64}\.json$/.test(filename)) continue;
		try {
			const record = await getStorageData('.skia/channels/' + filename);
			if (!record?.key || record.key !== normalizeLicenseKeyValue(record.key) ||
				!Number.isFinite(record.createdAt) || !Number.isFinite(record.verifiedAt)) continue;
			const current = channelRecords.get(record.key) ||
				await registerChannel(record.key, record.createdAt, record.verifiedAt);
			if (filename !== current.fileId + '.json') continue;
			current.createdAt = record.createdAt;
			if (await chatSessionExists(record.key)) sessions.push(current);
		} catch (error) {
			trigger_error(error);
		}
	}
	return sessions.sort((a, b) => b.createdAt - a.createdAt).map(record => record.key);
}

async function trimStoredChatSessions() {
	const sessionIds = await getStoredChatSessionIds();
	if (sessionIds.length <= MAX_CHAT_HISTORY_SESSIONS) {
		return;
	}

	const retainedSessionIds = sessionIds
		.filter((sessionId) => sessionId !== activeChatSessionId)
		.slice(0, MAX_CHAT_HISTORY_SESSIONS - 1);

	if (activeChatSessionId) {
		retainedSessionIds.push(activeChatSessionId);
	}

	const retainedSessionIdSet = new Set(retainedSessionIds);
	for (const sessionId of sessionIds) {
		if (retainedSessionIdSet.has(sessionId)) {
			continue;
		}

		await removeChatSessionStorage(sessionId);
		console.log(`[ChatHistory] session-trimmed | sessionId=[private]`);
	}
}

async function removeInactiveEmptyChatSessions(sessionIds) {
	const retainedSessionIds = [];
	for (const sessionId of sessionIds) {
		if (sessionId === activeChatSessionId || await chatSessionHasConversation(sessionId)) {
			retainedSessionIds.push(sessionId);
			continue;
		}

		if (sessionId !== activeChatSessionId) {
			await removeChatSessionStorage(sessionId);
		}
	}

	return retainedSessionIds;
}

function formatChatHistoryDate(sessionId) {
	const date = new Date(channelRecords.get(sessionId).createdAt);
	return date.toLocaleString([], {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

async function openChatSession(sessionId) {
	if (isChatSaving) return;
	await activateChatSession(sessionId);
	document.getElementById('chat-form').hidden = false;
	console.log(`[ChatHistory] session-open | sessionId=[private]`);
	closeAllModalsAndResetButtons();
	trigger_correct(`Opened channel “${document.getElementById('conversation-title').innerHTML}”.`);
	await reloadChatFromStorage();
}

async function deleteChatSession(sessionId) {
	if (isChatSaving) return;
	if (!window.confirm('Leaving this conversation will remove it from your device. Other members may keep their copies.\n\nLeave this conversation?')) return;
	const departure = await makeMembershipEvent('removed', sessionId);
	const recipients = (await getStorageData(`.skia/connected-peers-${channelFileId(sessionId)}.json`) || []).filter(id => id !== departure.peerId);
	if (recipients.length) {
		await setStorageData(`.skia/departure-${departure.id}.json`, { today: sessionId, departure, recipients });
	}
	await removeChatSessionStorage(sessionId);
	await removeStorageData(`.skia/connected-peers-${channelFileId(sessionId)}.json`);
	document.dispatchEvent(new CustomEvent('group-left', { detail: sessionId }));
	channelRecords.delete(sessionId);
	console.log(`[ChatHistory] session-delete | sessionId=[private] | wasActive=${sessionId === activeChatSessionId}`);

	if (sessionId === activeChatSessionId) {
		activeChatSessionId = '';
		document.dispatchEvent(new CustomEvent('active-group-changed', { detail: '' }));
		setActiveChannelTitle('');
		document.getElementById('active-group-date').textContent = '';
		await removeStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY);
		document.getElementById('chat-container').replaceChildren();
		await ensureActiveChatSession();
		await reloadChatFromStorage();
		closeAllModalsAndResetButtons();
	}

	await renderChatHistory();
	trigger_correct(`You left “${sessionId}”.`);
}

async function renderChatHistory() {
	const historyBox = document.getElementById('channel-history-list');
	await ensureActiveChatSession();
	const sessionIds = await removeInactiveEmptyChatSessions(await getStoredChatSessionIds());
	document.getElementById('leave-channel-button').disabled = !activeChatSessionId;
	const list = document.createDocumentFragment();

	for (const sessionId of sessionIds) {
		const item = document.createElement('div');
		item.dataset.sessionId = sessionId;
		item.className = `chat-item${sessionId === activeChatSessionId ? ' selected' : ''}`;

		const openButton = document.createElement('a');
		openButton.href = '#';
		openButton.className = 'chat-link';
		openButton.addEventListener('click', (event) => {
			event.preventDefault();
			openChatSession(sessionId).catch(error => trigger_error(error));
		});

		const title = document.createElement('h3');
		title.textContent = sessionId;
		const date = document.createElement('small');
		date.textContent = formatChatHistoryDate(sessionId);
		openButton.append(title, date);

		const leaveButton = document.createElement('button');
		leaveButton.type = 'button';
		leaveButton.className = 'chat-delete';
		leaveButton.textContent = '🗑️';
		leaveButton.setAttribute('aria-label', `Delete ${title.textContent} from this device`);
		leaveButton.addEventListener('click', async () => {
			leaveButton.disabled = true;
			try {
				await deleteChatSession(sessionId);
			} catch (error) {
				trigger_error(error);
			} finally {
				leaveButton.disabled = false;
			}
		});
		item.append(openButton, leaveButton);
		list.appendChild(item);
	}
	historyBox.replaceChildren(list);
}

function setupChatHistoryButton() {
	const historyButton = document.getElementById('history-button');
	if (!historyButton || historyButton.dataset.chatHistoryBound === 'true') {
		return;
	}

	historyButton.dataset.chatHistoryBound = 'true';
	const leaveButton = document.getElementById('leave-channel-button');
	leaveButton.addEventListener('click', async () => {
		leaveButton.disabled = true;
		try {
			if (activeChatSessionId) await deleteChatSession(activeChatSessionId);
		} catch (error) {
			trigger_error(error);
		} finally {
			leaveButton.disabled = !activeChatSessionId;
		}
	});
	historyButton.addEventListener('click', async function (event) {
		event.preventDefault();
		const historyDiv = document.getElementById('historydiv');
		if (historyDiv?.classList.contains('open')) {
			closeAllModalsAndResetButtons();
			return;
		}

		openHistoryPanelUI();
	});
}

window.ensureActiveChatSession = ensureActiveChatSession;
window.getActiveChatJsonStorageKey = getActiveChatJsonStorageKey;
window.renderChatHistory = renderChatHistory;

window.addEventListener('load', setupChatHistoryButton);
